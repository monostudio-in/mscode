package com.editor.mscode.terminal;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Binder;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Android Foreground Service that owns all terminal sessions and background processes.
 *
 * Native mode (default): libtoybox.so + optional Termux-style $PREFIX bootstrap.
 * No proot in sessions. proot only for C/C++ helper. No Alpine.
 * PTY / JNI / notification / WakeLock logic is unchanged.
 */
public class TerminalForegroundService extends Service {

    private static final String TAG         = "TerminalService";
    private static final String CHANNEL_ID  = "mscode_terminal";
    private static final int    NOTIF_ID    = 1001;

    public static final String ACTION_STOP = "com.editor.mscode.terminal.STOP";

    public class LocalBinder extends Binder {
        public TerminalForegroundService getService() {
            return TerminalForegroundService.this;
        }
    }

    private final IBinder binder = new LocalBinder();

    @Override
    public IBinder onBind(Intent intent) { return binder; }

    // ─── Event callback ───────────────────────────────────────────────────────

    public interface EventCallback {
        void onData(String sessionId, String data);
        void onExit(String sessionId, int exitCode);
        void onLog(String message);
    }

    private EventCallback eventCallback;

    public void setEventCallback(EventCallback cb) {
        this.eventCallback = cb;
    }

    private void emit(String sessionId, String data) {
        if (eventCallback != null) eventCallback.onData(sessionId, data);
    }
    private void emitExit(String sessionId, int code) {
        if (eventCallback != null) eventCallback.onExit(sessionId, code);
    }
    private void emitLog(String msg) {
        Log.d(TAG, msg);
        if (eventCallback != null) eventCallback.onLog(msg);
    }

    // ─── Setup ────────────────────────────────────────────────────────────────

    public boolean isRootfsReady() {
        return rootfs.isRootfsReady();
    }

    public boolean isBootstrapReady() {
        return rootfs.isBootstrapReady();
    }

    public String getPrefixPath() {
        return rootfs.getPrefixPath();
    }

    /**
     * Native + Termux bootstrap setup.
     * Ensures toybox, home/tmp, then downloads/extracts $PREFIX (filesDir/usr).
     * Alpine / proot are intentionally skipped.
     */
    public void ensureSetup(String arch) throws Exception {
        synchronized (rootfsLock) {
            rootfs.ensureNativeBinaries();
            rootfs.ensureBootstrap(arch);
        }
        // Shared env for background pkg/git / LSP — always HOME-anchored
        if (scriptWriter != null) {
            try {
                scriptWriter.writeSharedEnv();
            } catch (Exception e) {
                emitLog("mscode_env.sh write: " + e.getMessage());
            }
        }
    }

    /**
     * Install Termux packages into $PREFIX (online).
     * Bootstrap must already be ready.
     *
     * @param packages  e.g. ["git", "curl"]
     * @param arch      device ABI (aarch64 / arm / x86_64)
     * @return summary text
     */
    public String pkgInstall(java.util.List<String> packages, String arch) throws Exception {
        synchronized (rootfsLock) {
            if (!rootfs.isBootstrapReady()) {
                rootfs.ensureBootstrap(arch);
            }
        }
        PkgInstaller installer = new PkgInstaller(rootfs, arch);
        String result = installer.install(packages, msg -> emitLog("[pkg] " + msg));
        // PREFIX/bin changed — force shared env rebuild
        try {
            if (scriptWriter != null) {
                scriptWriter.invalidateSharedEnv();
                scriptWriter.writeSharedEnv();
            }
        } catch (Exception e) {
            emitLog("env refresh after pkg: " + e.getMessage());
        }
        return result;
    }

    public java.util.List<String> pkgListInstalled() {
        PkgInstaller installer = new PkgInstaller(rootfs, "aarch64");
        return installer.listInstalled();
    }

    /** Packages visible for Clear Data UI. */
    public java.util.List<String> listTerminalPackages(String execType) {
        java.util.List<String> out = new java.util.ArrayList<>();
        if ("native".equals(execType)) {
            out.addAll(pkgListInstalled());
            return out;
        }
        // Alpine: parse /lib/apk/db/installed for "P:pkgname" lines
        java.io.File db = new java.io.File(rootfs.getRootfsPath(), "lib/apk/db/installed");
        if (!db.isFile()) return out;
        try (java.io.BufferedReader br = new java.io.BufferedReader(
                new java.io.InputStreamReader(new java.io.FileInputStream(db), "UTF-8"))) {
            String line;
            while ((line = br.readLine()) != null) {
                if (line.startsWith("P") && line.length() > 2) {
                    out.add(line.substring(2).trim());
                }
            }
        } catch (Exception e) {
            emitLog("listTerminalPackages proot: " + e.getMessage());
        }
        java.util.Collections.sort(out);
        return out;
    }

    /**
     * packages empty → wipe whole backend data dir.
     * packages set → remove package markers/files (native) or note apk del needed.
     */
    public String clearTerminalData(String execType, java.util.List<String> packages) throws Exception {
        if (packages == null || packages.isEmpty()) {
            // Full wipe — kill sessions of that type first
            try { killAllSessionsOfType(execType); } catch (Exception ignored) {}
            if ("native".equals(execType)) {
                java.io.File prefix = new java.io.File(rootfs.getPrefixPath());
                deleteRecursive(prefix);
                prefix.mkdirs();
                emitLog("Wiped native $PREFIX");
                return "Native terminal data cleared. Re-open a terminal to reinstall bootstrap.";
            } else {
                java.io.File alpine = new java.io.File(rootfs.getRootfsPath());
                deleteRecursive(alpine);
                emitLog("Wiped Alpine rootfs");
                return "Linux (Alpine) data cleared. Re-open a proot terminal to download rootfs again.";
            }
        }
        // Selective package remove
        if ("native".equals(execType)) {
            int n = 0;
            java.io.File infoDir = new java.io.File(rootfs.getPrefixPath(), "var/lib/dpkg/info");
            for (String pkg : packages) {
                java.io.File list = new java.io.File(infoDir, pkg + ".list");
                if (list.isFile()) {
                    try (java.io.BufferedReader br = new java.io.BufferedReader(
                            new java.io.InputStreamReader(new java.io.FileInputStream(list), "UTF-8"))) {
                        String path;
                        while ((path = br.readLine()) != null) {
                            path = path.trim();
                            if (path.isEmpty() || path.startsWith("#")) continue;
                            // paths in list are relative to /data/data/.../files or absolute under PREFIX
                            java.io.File f = path.startsWith("/") ? new java.io.File(path)
                                : new java.io.File(rootfs.getPrefixPath(), path);
                            if (f.isFile()) f.delete();
                        }
                    } catch (Exception e) {
                        emitLog("remove " + pkg + ": " + e.getMessage());
                    }
                    list.delete();
                    n++;
                }
            }
            return "Removed " + n + " native package(s). If something remains, remove it from the terminal with pkg.";
        }
        // proot selective — try best-effort file removal is unsafe; ask shell
        throw new Exception(
            "Selective Alpine package removal failed from UI. Open the Linux terminal and run: apk del "
                + String.join(" ", packages));
    }

    private void deleteRecursive(java.io.File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            java.io.File[] kids = f.listFiles();
            if (kids != null) for (java.io.File k : kids) deleteRecursive(k);
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }


    // ─── State ────────────────────────────────────────────────────────────────

    private final ConcurrentHashMap<String, TerminalSession> sessions
        = new ConcurrentHashMap<>();

    private final Object rootfsLock = new Object();

    private RootfsManager    rootfs;
    /** Native (Bionic + $PREFIX) session builder. */
    private TerminalCommandBuilder nativeBuilder;
    /** Alpine proot session builder. */
    private ProotCommandBuilder prootBuilder;
    private InitScriptWriter  scriptWriter;

    private PowerManager.WakeLock wakeLock;
    private boolean wakeLockHeld = false;

    // ─── Lifecycle ────────────────────────────────────────────────────────────

    // Tracks whether we currently hold the foreground state — after a time-limit
    // release (onTimeout) or a failed startForeground() call, we keep running as
    // a plain background service instead of retrying in a crash loop.
    private volatile boolean foregroundActive = false;

    @Override
    public void onCreate() {
        super.onCreate();
        rootfs        = new RootfsManager(this);
        scriptWriter  = new InitScriptWriter(rootfs);
        createNotificationChannel();
        // Never let a startup failure (incl. FGS quota already exhausted from a
        // previous long session) crash the whole app — startAsForeground() is
        // fully self-contained and never throws.
        startAsForeground("Terminal ready");
        emitLog("TerminalForegroundService started (native + Termux bootstrap mode)");
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        // Re-assert foreground on every start (required after process death / demotion)
        int n = sessions != null ? sessions.size() : 0;
        startAsForeground(n > 0
                ? ("Terminal running — " + n + " session" + (n == 1 ? "" : "s"))
                : "Terminal ready");
        return START_STICKY;
    }

    /**
     * Uses the "specialUse" foreground service type, which — unlike dataSync —
     * has no Android 15 execution-time quota, since this service legitimately
     * needs to run for as long as the user keeps a terminal/LSP session open.
     *
     * This method is defensive by design and NEVER throws: any failure here
     * (permission revoked, OEM restriction, or any other platform error) is
     * caught, logged, and the service simply continues running without FGS
     * protection rather than taking the whole app process down with it.
     * Returns true if the notification is now showing in the foreground state.
     */
    private boolean startAsForeground(String text) {
        try {
            Notification n = buildNotification(text);
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                // Pre-34 devices don't require/understand an explicit type param.
                startForeground(NOTIF_ID, n);
            }
            foregroundActive = true;
            return true;
        } catch (Throwable t) {
            // Covers ForegroundServiceStartNotAllowedException (quota/background
            // start restrictions) and anything else the platform can throw here.
            Log.e(TAG, "startForeground failed — continuing without FGS protection", t);
            foregroundActive = false;
            try {
                // Still surface a plain (non-foreground) notification so the
                // user can see terminal status, best-effort only.
                NotificationManager nm = getSystemService(NotificationManager.class);
                if (nm != null) nm.notify(NOTIF_ID, buildNotification(text));
            } catch (Throwable ignored) {
                /* not critical — never escalate */
            }
            return false;
        }
    }

    /**
     * Android 15+ (API 35) callback: fired when a time-limited foreground
     * service type is about to be forcibly stopped by the system. Releasing
     * the foreground state here ourselves — instead of letting the system do
     * it — avoids the ForegroundServiceDidNotStartInTimeException crash that
     * happens if we try to call startForeground() again after the quota for
     * this window is exhausted. Sessions and the bound service keep running;
     * we just lose FGS protection until the rolling quota window frees up.
     */
    @Override
    public void onTimeout(int startId, int fgsType) {
        Log.w(TAG, "FGS time limit reached (type=" + fgsType + ") — releasing foreground state");
        foregroundActive = false;
        try {
            stopForeground(STOP_FOREGROUND_DETACH);
        } catch (Throwable t) {
            Log.w(TAG, "stopForeground in onTimeout failed", t);
        }
    }

    @Override
    public void onDestroy() {
        for (TerminalSession s : sessions.values()) cleanupSession(s);
        sessions.clear();
        releaseWakeLock();
        super.onDestroy();
    }

    // ─── Public API ───────────────────────────────────────────────────────────

    public void initBuilder(String nativeLibDir) {
        this.nativeBuilder = new TerminalCommandBuilder(rootfs, nativeLibDir);
        this.prootBuilder  = new ProotCommandBuilder(rootfs, nativeLibDir);
    }

    /**
     * Starts a new PTY terminal session.
     *
     * @param sessionId   Unique ID.
     * @param projectPath Android path to open in the terminal.
     * @param type        "local" | "server".
     * @param arch        Device ABI (used for bootstrap if needed).
     * @param rows        Initial terminal rows.
     * @param cols        Initial terminal columns.
     * @param execType    "native" | "proot" — exclusive-mode tag.
     */
    public void startSession(String sessionId, String projectPath,
                             String type, String arch,
                             int rows, int cols) throws Exception {
        startSession(sessionId, projectPath, type, arch, rows, cols, "native");
    }

    public void startSession(String sessionId, String projectPath,
                             String type, String arch,
                             int rows, int cols, String execType) throws Exception {

        if (sessions.containsKey(sessionId))
            throw new IllegalStateException("Session '" + sessionId + "' already exists");

        if (nativeBuilder == null || prootBuilder == null)
            throw new IllegalStateException("Builder not initialised — call initBuilder() first");

        String mode = ("proot".equals(execType)) ? "proot" : "native";
        String[] cmd;
        String[] env;
        String cwd;
        String initPath = rootfs.getFilesDir() + "/init_" + sessionId + ".sh";
        String workDir;

        if ("proot".equals(mode)) {
            // ── Alpine via proot ──────────────────────────────────────────────
            synchronized (rootfsLock) {
                rootfs.ensureBinaries(arch);
                rootfs.ensureRootfs(arch);
                rootfs.ensureTmpDir();
                // Alpine guest tmp under rootfs
                new File(rootfs.getRootfsPath(), "tmp").mkdirs();
            }

            cwd = (projectPath != null && new File(projectPath).isDirectory())
                ? projectPath
                : "/root";

            scriptWriter.writeProot(initPath, cwd);
            cmd = prootBuilder.buildSessionCommand(initPath);
            env = prootBuilder.buildSessionEnv();
            // proot itself runs from host filesDir (loaders resolve here)
            workDir = rootfs.getFilesDir();

            emitLog("🚀 Starting [" + sessionId + "] PROOT Alpine " + type
                    + " rootfs=" + rootfs.getRootfsPath()
                    + " → " + cwd);
        } else {
            // ── Native Bionic + $PREFIX ───────────────────────────────────────
            synchronized (rootfsLock) {
                rootfs.ensureNativeBinaries();
                try {
                    if (!rootfs.isBootstrapReady()) {
                        rootfs.ensureBootstrap(arch);
                    }
                } catch (Exception e) {
                    emitLog("Bootstrap not ready yet: " + e.getMessage()
                            + " (shell still works with toybox)");
                }
            }

            cwd = (projectPath != null && new File(projectPath).isDirectory())
                ? projectPath
                : rootfs.getHomePath();

            scriptWriter.write(initPath, cwd);
            cmd = nativeBuilder.buildSessionCommand(initPath);
            env = nativeBuilder.buildSessionEnv(initPath);
            workDir = rootfs.getHomePath();

            emitLog("🚀 Starting [" + sessionId + "] NATIVE " + type
                    + " PREFIX=" + rootfs.getPrefixPath()
                    + " → " + cwd);
        }

        TerminalSession session = new TerminalSession(sessionId);
        session.type = type;
        session.execType = mode;
        sessions.put(sessionId, session);

        int[] pids = new int[1];
        session.ptyFd = PtyEngine.createSubprocess(cmd, env,
                                                    workDir,
                                                    pids, rows, cols);
        if (session.ptyFd < 0) {
            sessions.remove(sessionId);
            scriptWriter.cleanup(initPath);
            throw new RuntimeException("PTY subprocess creation failed");
        }

        session.childPid = pids[0];
        session.pfd      = android.os.ParcelFileDescriptor.adoptFd(session.ptyFd);
        session.out      = new FileOutputStream(session.pfd.getFileDescriptor());
        session.in       = new FileInputStream(session.pfd.getFileDescriptor());
        session.running  = true;

        emitLog("🟢 [" + sessionId + "] pid=" + session.childPid);
        updateNotification(sessions.size() + " session(s) running");
        acquireWakeLock();

        final String sid = sessionId;
        session.readThread = new Thread(() -> {
            try {
                byte[] buf = new byte[4096]; int n;
                while (session.running && (n = session.in.read(buf)) != -1) {
                    emit(sid, new String(buf, 0, n, "UTF-8"));
                }
            } catch (Exception ignored) {}
            finally {
                session.running = false;
                scriptWriter.cleanup(initPath);
                int exitCode = PtyEngine.waitForChild(session.childPid);
                emitExit(sid, exitCode);
                sessions.remove(sid);
                if (sessions.isEmpty()) {
                    releaseWakeLock();
                    updateNotification("Terminal ready");
                } else {
                    updateNotification(sessions.size() + " session(s) running");
                }
            }
        }, "pty-read-" + sessionId);
        session.readThread.setDaemon(true);
        session.readThread.start();
    }

    public void write(String sessionId, String data) throws IOException {
        TerminalSession s = sessions.get(sessionId);
        if (s == null || !s.running) return;
        s.out.write(data.getBytes("UTF-8"));
        s.out.flush();
    }

    public void execute(String sessionId, String command) throws IOException {
        write(sessionId, command + "\n");
    }

    public void resize(String sessionId, int rows, int cols) {
        TerminalSession s = sessions.get(sessionId);
        if (s != null && s.ptyFd >= 0) PtyEngine.resizePty(s.ptyFd, rows, cols);
    }

    public void sendInterrupt(String sessionId) {
        TerminalSession s = sessions.get(sessionId);
        if (s != null && s.childPid > 0) PtyEngine.sendSignal(-s.childPid, 2);
    }

    public void closeSession(String sessionId) {
        cleanupSession(sessions.remove(sessionId));
        if (sessions.isEmpty()) {
            releaseWakeLock();
            updateNotification("Terminal ready");
        } else {
            updateNotification(sessions.size() + " session(s) running");
        }
    }

    /**
     * Exclusive-mode helper: kill every PTY session tagged with {@code execType}
     * ("native" | "proot"). Also tears down background jobs / process servers when
     * the frontend KILL_SCOPE includes them (best-effort here).
     */
    public int killAllSessionsOfType(String execType) {
        if (execType == null || execType.isEmpty()) return 0;
        String mode = execType;
        java.util.ArrayList<String> ids = new java.util.ArrayList<>();
        for (TerminalSession s : sessions.values()) {
            if (s != null && mode.equals(s.execType)) {
                ids.add(s.id);
            }
        }
        for (String id : ids) {
            try {
                // soft: interrupt process group
                sendInterrupt(id);
            } catch (Exception ignored) {}
        }
        // brief grace is handled on the JS side; force close immediately here
        for (String id : ids) {
            try {
                closeSession(id);
            } catch (Exception ignored) {}
        }
        // Background + process servers — scope decided by caller; we clear all bg
        // when switching away from native (bg is native-only today).
        if ("native".equals(mode)) {
            try {
                for (String bgId : new java.util.ArrayList<>(backgroundProcesses.keySet())) {
                    killBackgroundProcess(bgId);
                }
            } catch (Exception ignored) {}
            try {
                stopAllProcessServers();
            } catch (Exception ignored) {}
        }
        emitLog("killAllSessionsOfType(" + mode + ") closed " + ids.size() + " session(s)");
        return ids.size();
    }

    /** Distinct execTypes currently running (for exclusive-check). */
    public java.util.List<String> getActiveExecTypes() {
        java.util.LinkedHashSet<String> set = new java.util.LinkedHashSet<>();
        for (TerminalSession s : sessions.values()) {
            if (s != null && s.running) {
                set.add(s.execType != null ? s.execType : "native");
            }
        }
        return new java.util.ArrayList<>(set);
    }

    public boolean isRunning(String sessionId) {
        TerminalSession s = sessions.get(sessionId);
        return s != null && s.running;
    }

    public TerminalSession getSession(String sessionId) {
        return sessions.get(sessionId);
    }

    public List<String> getAllSessionIds() {
        return new ArrayList<>(sessions.keySet());
    }

    // ─── Background execute (no PTY) ─────────────────────────────────────────

    /**
     * Runs a command with native toybox ash -c (no PTY).
     */
    public BackgroundResult backgroundExecute(String command) throws Exception {
        if (nativeBuilder == null)
            throw new IllegalStateException("Builder not initialised");

        // Ensure dirs + shared env exist
        synchronized (rootfsLock) {
            rootfs.ensureNativeBinaries();
            try {
                if (scriptWriter != null) scriptWriter.writeSharedEnv();
            } catch (Exception e) {
                emitLog("bgExec writeSharedEnv: " + e.getMessage());
            }
        }

        String[] cmd = nativeBuilder.buildBackgroundCommand(command);

        ProcessBuilder pb = new ProcessBuilder(cmd);
        pb.environment().clear();
        pb.environment().putAll(nativeBuilder.buildBackgroundEnvMap());
        pb.directory(new File(rootfs.getHomePath()));
        pb.redirectErrorStream(true);

        Process proc     = pb.start();
        byte[]  output   = readAll(proc.getInputStream());
        int     exitCode = proc.waitFor();

        return new BackgroundResult(new String(output, "UTF-8"), exitCode);
    }

    public static class BackgroundResult {
        public final String output;
        public final int    exitCode;
        BackgroundResult(String output, int exitCode) {
            this.output   = output;
            this.exitCode = exitCode;
        }
    }

    // ─── Streaming Background Execute ─────────────────────────────────────────

    public interface BackgroundStreamListener {
        void onData(String data);
    }

    private final Map<String, Process> backgroundProcesses = new ConcurrentHashMap<>();

    private final ConcurrentHashMap<Integer, ProcessServer> processServers
        = new ConcurrentHashMap<>();

    public interface BackgroundProcessListener {
        void onData(String data);
        void onExit(int exitCode);
    }

    public void streamBackgroundExecute(
            String sessionId, String[] cmd,
            Map<String, String> env, String cwd,
            BackgroundProcessListener listener
    ) {
        new Thread(() -> {
            try {
                // Guarantee native bins + mscode_env.sh so zip()/elf wrappers exist
                // even when no interactive terminal session was ever opened.
                synchronized (rootfsLock) {
                    try {
                        rootfs.ensureNativeBinaries();
                    } catch (Exception e) {
                        emitLog("bg ensureNativeBinaries: " + e.getMessage());
                    }
                    try {
                        if (scriptWriter != null) scriptWriter.writeSharedEnv();
                    } catch (Exception e) {
                        emitLog("bg writeSharedEnv: " + e.getMessage());
                    }
                }

                ProcessBuilder pb = new ProcessBuilder(cmd);
                pb.environment().clear();
                if (env != null) pb.environment().putAll(env);

                // ProcessBuilder.directory must be a real filesystem path.
                // content:// (SAF) or missing dirs → fall back to app home/tmp.
                File workDir = null;
                if (cwd != null && !cwd.isEmpty()
                        && !cwd.startsWith("content:")
                        && !cwd.startsWith("content://")) {
                    File cand = new File(cwd);
                    if (cand.isDirectory()) workDir = cand;
                }
                if (workDir == null) {
                    try {
                        File tmp = new File(rootfs.getTmpPath());
                        if (!tmp.exists()) tmp.mkdirs();
                        workDir = tmp.isDirectory() ? tmp : new File(rootfs.getHomePath());
                    } catch (Exception ignored) {
                        workDir = new File(rootfs.getHomePath());
                    }
                }
                pb.directory(workDir);
                pb.redirectErrorStream(true);

                Process process = pb.start();
                backgroundProcesses.put(sessionId, process);

                InputStream in = process.getInputStream();
                byte[] buf = new byte[4096]; int len;
                while ((len = in.read(buf)) != -1) {
                    if (listener != null) listener.onData(new String(buf, 0, len));
                }

                int exitCode = process.waitFor();
                backgroundProcesses.remove(sessionId);
                if (listener != null) listener.onExit(exitCode);

            } catch (Exception e) {
                if (listener != null) {
                    listener.onData("\n[Service Error] " + e.getMessage() + "\n");
                    listener.onExit(-1);
                }
                backgroundProcesses.remove(sessionId);
            }
        }).start();
    }

    public void killBackgroundProcess(String sessionId) {
        if (sessionId == null) return;
        Process p = backgroundProcesses.remove(sessionId);
        if (p == null) return;
        new Thread(() -> {
            try {
                p.destroy();
                if (p.isAlive()) {
                    try { Thread.sleep(150); } catch (InterruptedException ignored) {}
                    if (p.isAlive()) p.destroyForcibly();
                }
            } catch (Throwable ignored) {}
        }, "bg-kill-" + sessionId).start();
    }

    // ─── LSP / ProcessServer ─────────────────────────────────────────────────

    /**
     * Starts a WebSocket↔stdio bridge.
     * Command runs under native toybox ash -c.
     */
    /** @deprecated Prefer {@link #spawnProcessServer(String, String)} with execType. */
    public int spawnProcessServer(String shellCommand) throws Exception {
        return spawnProcessServer(shellCommand, "native");
    }

    /**
     * Spawn LSP ProcessServer.
     * @param execType "native" (Termux $PREFIX) or "proot" (Alpine)
     */
    public int spawnProcessServer(String shellCommand, String execType) throws Exception {
        if (nativeBuilder == null || prootBuilder == null)
            throw new IllegalStateException("Builder not initialised");

        boolean useProot = "proot".equals(execType);

        synchronized (rootfsLock) {
            if (useProot) {
                String arch = android.os.Build.SUPPORTED_ABIS.length > 0
                    ? android.os.Build.SUPPORTED_ABIS[0] : "arm64-v8a";
                // Map Android ABI → alpine arch used by RootfsManager
                if (arch.contains("arm64") || arch.contains("aarch64")) arch = "aarch64";
                else if (arch.contains("armeabi") || arch.contains("arm")) arch = "armhf";
                else if (arch.contains("x86_64")) arch = "x86_64";
                else if (arch.contains("x86")) arch = "x86";
                rootfs.ensureBinaries(arch);
                rootfs.ensureRootfs(arch);
            } else {
                rootfs.ensureNativeBinaries();
            }
        }

        String rewritten;
        String[] cmd;
        java.util.Map<String, String> envMap;

        if (useProot) {
            // Inside Alpine binaries are executable; no linker rewrite needed.
            rewritten = rewriteLspCommandProot(shellCommand);
            emitLog("🔌 LSP (proot) raw: " + shellCommand);
            emitLog("🔌 LSP (proot) rewritten: " + rewritten);
            cmd = prootBuilder.buildBackgroundCommand(rewritten);
            envMap = prootBuilder.buildBackgroundEnvMap();
        } else {
            // Rewrite common langserver CLIs so they run via node + linker.
            // PREFIX/bin/* is not directly executable (targetSdk>28).
            rewritten = rewriteLspCommand(shellCommand);
            emitLog("🔌 LSP (native) raw: " + shellCommand);
            emitLog("🔌 LSP (native) rewritten: " + rewritten);
            cmd = nativeBuilder.buildBackgroundCommand(rewritten);
            envMap = nativeBuilder.buildBackgroundEnvMap();
        }

        emitLog("🔌 LSP argv: " + java.util.Arrays.toString(cmd));
        if (envMap != null) {
            String prefix = envMap.get("PREFIX");
            String path = envMap.get("PATH");
            String home = envMap.get("HOME");
            emitLog("🔌 LSP env PREFIX=" + prefix + " HOME=" + home);
            emitLog("🔌 LSP env PATH=" + (path != null && path.length() > 160
                ? path.substring(0, 160) + "…" : path));
        }

        int port = ProcessServer.findFreePort();
        ProcessServer server = new ProcessServer(port, cmd, envMap, this::emitLog);
        server.startAndAwait();
        processServers.put(port, server);
        emitLog("🔌 ProcessServer listening on port " + port
            + " execType=" + execType
            + " (stderr/exit will appear as [LSP] / [LSP-stderr] logs)");
        return port;
    }

    /**
     * Alpine/proot: pyright is a real executable under /usr/local/bin or via node modules.
     */
    private String rewriteLspCommandProot(String shellCommand) {
        if (shellCommand == null) return "";
        String s = shellCommand.trim();
        if (s.startsWith("pyright-langserver") || s.contains("pyright-langserver")) {
            return "if command -v pyright-langserver >/dev/null 2>&1; then "
                 + "  exec pyright-langserver --stdio; "
                 + "elif [ -f /usr/lib/node_modules/pyright/dist/pyright-langserver.js ]; then "
                 + "  exec node /usr/lib/node_modules/pyright/dist/pyright-langserver.js --stdio; "
                 + "elif [ -f /usr/local/lib/node_modules/pyright/dist/pyright-langserver.js ]; then "
                 + "  exec node /usr/local/lib/node_modules/pyright/dist/pyright-langserver.js --stdio; "
                 + "else "
                 + "  echo '[LSP] pyright-langserver not found in Alpine' >&2; exit 127; "
                 + "fi";
        }
        return s;
    }

    /**
     * Map "pyright-langserver --stdio" → run the JS entry via node (elf/linker).
     * Falls back to the original command when no rewrite applies.
     */
    private String rewriteLspCommand(String shellCommand) {
        if (shellCommand == null) return "";
        String s = shellCommand.trim();
        String prefix = rootfs.getPrefixPath();

        // pyright (npm global under $PREFIX)
        if (s.startsWith("pyright-langserver") || s.contains("pyright-langserver")) {
            String js = prefix + "/lib/node_modules/pyright/dist/pyright-langserver.js";
            String node = prefix + "/bin/node";
            // node is wrapped by mscode_env.sh as a function using linker
            return "if [ -f \"" + js + "\" ]; then "
                 + "node \"" + js + "\" --stdio; "
                 + "else "
                 + "node \"$(npm root -g 2>/dev/null)/pyright/dist/pyright-langserver.js\" --stdio; "
                 + "fi";
        }

        // typescript-language-server needs classic lib/tsserver.js (not TS7).
        // Outer TLS can handshake while the inner tsserver child (forked by TLS)
        // still fails: on Android filesDir ELFs need linker, and Node fork() uses
        // execve(process.execPath) which does NOT go through shell wrappers.
        // Fix: LD_PRELOAD libtermux-exec.so + a small preload that overrides
        // child_process.fork/spawn to invoke $MSCODE_LINKER $NODE_BIN when needed.
        if (s.startsWith("typescript-language-server") || s.contains("typescript-language-server")) {
            String jsMjs = prefix + "/lib/node_modules/typescript-language-server/lib/cli.mjs";
            String jsJs  = prefix + "/lib/node_modules/typescript-language-server/lib/cli.js";
            String nodeBin = prefix + "/bin/node";
            String wrapJs = "mscode_ts_fork_fix.cjs";
            return "resolve_ts() { "
                 + "  TS=\"\"; "
                 + "  for c in "
                 + "    \"$PREFIX/lib/node_modules/typescript/lib/tsserver.js\" "
                 + "    \"$PREFIX/node_modules/typescript/lib/tsserver.js\" "
                 + "    \"$(npm root -g 2>/dev/null)/typescript/lib/tsserver.js\"; do "
                 + "    [ -f \"$c\" ] && TS=\"$c\" && break; "
                 + "  done; "
                 + "  if [ -z \"$TS\" ]; then "
                 + "    TS=\"$(find \"$PREFIX\" -path '*/typescript/lib/tsserver.js' 2>/dev/null | head -1)\"; "
                 + "  fi; "
                 + "}; "
                 + "resolve_ts; "
                 + "echo \"[LSP] resolved tsserver=$TS exists=$([ -n \"$TS\" ] && [ -f \"$TS\" ] && echo yes || echo no)\" >&2; "
                 + "if [ -z \"$TS\" ] || [ ! -f \"$TS\" ]; then "
                 // Classic TS 5.x ships lib/tsserver.js. @typescript/typescript6 and
                 // typescript@7 do NOT (only tsc.js / typescript.js / tsserverlibrary.js).
                 + "  echo \"[LSP] installing typescript@5.8.3 + typescript-language-server@4.3.3\" >&2; "
                 + "  npm uninstall -g --prefix \"$PREFIX\" typescript 2>/dev/null; "
                 + "  npm install -g --prefix \"$PREFIX\" "
                 + "    typescript@5.8.3 "
                 + "    typescript-language-server@4.3.3 >&2; "
                 + "  resolve_ts; "
                 + "fi; "
                 + "if [ -z \"$TS\" ] || [ ! -f \"$TS\" ]; then "
                 + "  echo \"[LSP] STILL no tsserver.js\" >&2; exit 1; "
                 + "fi; "
                 + "unset -f node 2>/dev/null; "
                 + "NODE_BIN=\"" + nodeBin + "\"; "
                 + "if [ ! -f \"$NODE_BIN\" ]; then echo \"[LSP] node missing $NODE_BIN\" >&2; exit 1; fi; "
                 + "if [ -z \"$MSCODE_LINKER\" ]; then "
                 + "  MSCODE_LINKER=/system/bin/linker64; "
                 + "  [ -x \"$MSCODE_LINKER\" ] || MSCODE_LINKER=/system/bin/linker; "
                 + "  export MSCODE_LINKER; "
                 + "fi; "
                 + "TEXEC=\"\"; OLDIFS=\"$IFS\"; IFS=\":\"; "
                 + "for _d in $LD_LIBRARY_PATH; do "
                 + "  [ -f \"$_d/libtermux-exec.so\" ] && TEXEC=\"$_d/libtermux-exec.so\" && break; "
                 + "done; IFS=\"$OLDIFS\"; "
                 + "if [ -n \"$TEXEC\" ]; then "
                 + "  export LD_PRELOAD=\"$TEXEC${LD_PRELOAD:+:$LD_PRELOAD}\"; "
                 + "  echo \"[LSP] LD_PRELOAD=$LD_PRELOAD\" >&2; "
                 + "else "
                 + "  echo \"[LSP] WARN: libtermux-exec.so not found\" >&2; "
                 + "fi; "
                 + "WRAP=\"$TMPDIR/" + wrapJs + "\"; "
                 + "cat > \"$WRAP\" << 'MSCODE_FORK_EOF'\n"
                 + "'use strict';\n"
                 + "const cp = require('child_process');\n"
                 + "const fs = require('fs');\n"
                 + "const path = require('path');\n"
                 + "const NODE_BIN = process.env.MSCODE_NODE_BIN || process.execPath;\n"
                 + "const LINKER = process.env.MSCODE_LINKER || '';\n"
                 + "try { Object.defineProperty(process, 'execPath', { value: NODE_BIN, configurable: true }); } catch (_) { process.execPath = NODE_BIN; }\n"
                 + "function needsLinker(file) {\n"
                 + "  if (!LINKER || !file) return false;\n"
                 + "  if (file.indexOf('/linker') !== -1) return false;\n"
                 + "  // App filesDir / PREFIX binaries usually not directly executable\n"
                 + "  if (file.indexOf('/data/user/') !== -1 || file.indexOf('/data/data/') !== -1) return true;\n"
                 + "  try { fs.accessSync(file, fs.constants.X_OK); return false; } catch (_) { return true; }\n"
                 + "}\n"
                 + "function wrapArgs(file, args) {\n"
                 + "  args = args ? Array.from(args) : [];\n"
                 + "  if (!needsLinker(file)) return { cmd: file, args: args };\n"
                 + "  // linker64 <elf> <args...>\n"
                 + "  return { cmd: LINKER, args: [file].concat(args) };\n"
                 + "}\n"
                 + "const _spawn = cp.spawn;\n"
                 + "const _spawnSync = cp.spawnSync;\n"
                 + "const _fork = cp.fork;\n"
                 + "cp.spawn = function(file, args, options) {\n"
                 + "  if (Array.isArray(file)) { options = args; args = file; file = process.execPath; }\n"
                 + "  const w = wrapArgs(file, args);\n"
                 + "  if (w.cmd !== file) console.error('[LSP-fork] spawn via linker:', w.cmd, w.args[0]);\n"
                 + "  return _spawn.call(cp, w.cmd, w.args, options);\n"
                 + "};\n"
                 + "cp.spawnSync = function(file, args, options) {\n"
                 + "  if (Array.isArray(file)) { options = args; args = file; file = process.execPath; }\n"
                 + "  const w = wrapArgs(file, args);\n"
                 + "  return _spawnSync.call(cp, w.cmd, w.args, options);\n"
                 + "};\n"
                 + "cp.fork = function(modulePath, args, options) {\n"
                 + "  if (typeof args === 'object' && args !== null && !Array.isArray(args)) { options = args; args = []; }\n"
                 + "  args = args ? Array.from(args) : [];\n"
                 + "  options = options ? Object.assign({}, options) : {};\n"
                 + "  // fork() always runs node; force execPath + linker via spawn path\n"
                 + "  const execPath = options.execPath || NODE_BIN;\n"
                 + "  const allArgs = [modulePath].concat(args);\n"
                 + "  if (needsLinker(execPath)) {\n"
                 + "    console.error('[LSP-fork] fork via linker:', LINKER, execPath, modulePath);\n"
                 + "    options.execPath = LINKER;\n"
                 + "    // Node treats options.execPath as the binary; put real node first in args\n"
                 + "    // Actually child_process.fork ignores custom args for node binary — use spawn fallback\n"
                 + "    const silent = options.silent; const stdio = options.stdio || (silent ? ['pipe','pipe','pipe','ipc'] : ['inherit','inherit','inherit','ipc']);\n"
                 + "    const env = Object.assign({}, process.env, options.env || {});\n"
                 + "    return _spawn.call(cp, LINKER, [execPath, modulePath].concat(args), Object.assign({}, options, { stdio: stdio, env: env }));\n"
                 + "  }\n"
                 + "  options.execPath = execPath;\n"
                 + "  return _fork.call(cp, modulePath, args, options);\n"
                 + "};\n"
                 + "console.error('[LSP-fork] preload active NODE_BIN=' + NODE_BIN + ' LINKER=' + LINKER);\n"
                 + "MSCODE_FORK_EOF\n"
                 + "export MSCODE_NODE_BIN=\"$NODE_BIN\"; "
                 + "export MSCODE_LINKER; "
                 + "echo \"[LSP] node=$NODE_BIN linker=$MSCODE_LINKER wrap=$WRAP\" >&2; "
                 + "\"$MSCODE_LINKER\" \"$NODE_BIN\" -e \"console.error('[LSP] node ok', process.version)\" >&2 "
                 + "  || { echo \"[LSP] node via linker failed\" >&2; exit 1; }; "
                 + "CLI=\"" + jsMjs + "\"; "
                 + "[ -f \"$CLI\" ] || CLI=\"" + jsJs + "\"; "
                 + "if [ ! -f \"$CLI\" ]; then CLI=\"$(npm root -g 2>/dev/null)/typescript-language-server/lib/cli.mjs\"; fi; "
                 + "echo \"[LSP] starting TLS $CLI\" >&2; "
                 + "exec \"$MSCODE_LINKER\" \"$NODE_BIN\" --require \"$WRAP\" \"$CLI\" --stdio";
        }

        // vscode-html-language-server (vscode-langservers-extracted)
        // Resolve real node ELF + MSCODE_LINKER (reliable on targetSdk>28).
        // Heavy stderr diagnostics so Output panel shows why the process dies.
        if (s.startsWith("vscode-html-language-server") || s.contains("vscode-html-language-server")) {
            String js = prefix + "/lib/node_modules/vscode-langservers-extracted/lib/html-language-server/node/htmlServerMain.js";
            String nodeBin = prefix + "/bin/node";
            return "echo \"[LSP] html rewrite start\" >&2; "
                 + "JS=\"" + js + "\"; "
                 + "PKG=\"$PREFIX/lib/node_modules/vscode-langservers-extracted\"; "
                 + "CORE_OK=0; "
                 + "if [ -f \"$PKG/node_modules/core-js/internals/to-string-tag-support.js\" ] "
                 + "   || [ -f \"$PREFIX/lib/node_modules/core-js/internals/to-string-tag-support.js\" ]; then "
                 + "  CORE_OK=1; "
                 + "fi; "
                 + "if [ ! -f \"$JS\" ] || [ \"$CORE_OK\" = \"0\" ]; then "
                 // $PREFIX/bin/node is not executable on targetSdk>28 — npm scripts
                 // fail with Permission denied and leave core-js half-installed.
                 + "  echo \"[LSP] repairing vscode-langservers-extracted (--ignore-scripts)…\" >&2; "
                 + "  npm uninstall -g --prefix \"$PREFIX\" vscode-langservers-extracted 2>/dev/null; "
                 + "  rm -rf \"$PKG\" 2>/dev/null; "
                 + "  npm install -g --prefix \"$PREFIX\" --ignore-scripts vscode-langservers-extracted >&2; "
                 + "  if [ -d \"$PKG\" ]; then "
                 + "    (cd \"$PKG\" && npm install --omit=dev --ignore-scripts) >&2 || true; "
                 + "    (cd \"$PKG\" && npm install core-js@3 --no-save --ignore-scripts) >&2 || true; "
                 + "  fi; "
                 + "  JS=\"" + js + "\"; "
                 + "  if [ ! -f \"$JS\" ]; then "
                 + "    JS=\"$(find \"$PKG\" -name htmlServerMain.js 2>/dev/null | head -1)\"; "
                 + "  fi; "
                 + "fi; "
                 + "if [ -z \"$JS\" ] || [ ! -f \"$JS\" ]; then "
                 + "  echo \"[LSP] htmlServerMain.js missing after install\" >&2; "
                 + "  ls -la \"$PKG\" 2>&1 | head -20 >&2; "
                 + "  exit 1; "
                 + "fi; "
                 + "NODE_BIN=\"" + nodeBin + "\"; "
                 + "if [ ! -f \"$NODE_BIN\" ]; then "
                 + "  NODE_BIN=\"$(command -v node 2>/dev/null || true)\"; "
                 + "fi; "
                 + "if [ -z \"$NODE_BIN\" ] || [ ! -f \"$NODE_BIN\" ]; then "
                 + "  echo \"[LSP] node binary missing\" >&2; exit 1; "
                 + "fi; "
                 + "if [ -z \"$MSCODE_LINKER\" ]; then "
                 + "  MSCODE_LINKER=/system/bin/linker64; "
                 + "  [ -x \"$MSCODE_LINKER\" ] || MSCODE_LINKER=/system/bin/linker; "
                 + "  export MSCODE_LINKER; "
                 + "fi; "
                 + "echo \"[LSP] html JS=$JS\" >&2; "
                 + "echo \"[LSP] html NODE=$NODE_BIN LINKER=$MSCODE_LINKER\" >&2; "
                 + "\"$MSCODE_LINKER\" \"$NODE_BIN\" -e \"console.error('[LSP] node ok', process.version)\" >&2 "
                 + "  || { echo \"[LSP] node via linker failed\" >&2; exit 1; }; "
                 + "PKG_ROOT=\"$(dirname \"$(dirname \"$(dirname \"$JS\")\")\")\"; "
                 + "echo \"[LSP] html PKG_ROOT=$PKG_ROOT\" >&2; "
                 + "cd \"$PKG_ROOT\" 2>/dev/null || true; "
                 + "echo \"[LSP] html spawning server…\" >&2; "
                 + "exec \"$MSCODE_LINKER\" \"$NODE_BIN\" \"$JS\" --stdio";
        }

        // vscode-css-language-server (same package; pyright-style node launch)
        if (s.startsWith("vscode-css-language-server") || s.contains("vscode-css-language-server")) {
            String bin = prefix + "/lib/node_modules/vscode-langservers-extracted/bin/vscode-css-language-server";
            String js  = prefix + "/lib/node_modules/vscode-langservers-extracted/lib/css-language-server/node/cssServerMain.js";
            return "BIN=\"" + bin + "\"; JS=\"" + js + "\"; "
                 + "if [ ! -f \"$BIN\" ] && [ ! -f \"$JS\" ]; then "
                 + "  echo \"[LSP] installing vscode-langservers-extracted…\" >&2; "
                 + "  npm install -g --prefix \"$PREFIX\" vscode-langservers-extracted >&2; "
                 + "fi; "
                 + "if [ -f \"$BIN\" ]; then "
                 + "  echo \"[LSP] css via bin=$BIN\" >&2; "
                 + "  node \"$BIN\" --stdio; "
                 + "elif [ -f \"$JS\" ]; then "
                 + "  echo \"[LSP] css via js=$JS\" >&2; "
                 + "  node \"$JS\" --stdio; "
                 + "else "
                 + "  echo \"[LSP] cssServerMain.js / bin missing\" >&2; exit 1; "
                 + "fi";
        }

        // vscode-json-language-server (same package)
        if (s.startsWith("vscode-json-language-server") || s.contains("vscode-json-language-server")) {
            String bin = prefix + "/lib/node_modules/vscode-langservers-extracted/bin/vscode-json-language-server";
            String js  = prefix + "/lib/node_modules/vscode-langservers-extracted/lib/json-language-server/node/jsonServerMain.js";
            return "BIN=\"" + bin + "\"; JS=\"" + js + "\"; "
                 + "if [ ! -f \"$BIN\" ] && [ ! -f \"$JS\" ]; then "
                 + "  echo \"[LSP] installing vscode-langservers-extracted…\" >&2; "
                 + "  npm install -g --prefix \"$PREFIX\" vscode-langservers-extracted >&2; "
                 + "fi; "
                 + "if [ -f \"$BIN\" ]; then "
                 + "  echo \"[LSP] json via bin=$BIN\" >&2; "
                 + "  node \"$BIN\" --stdio; "
                 + "elif [ -f \"$JS\" ]; then "
                 + "  echo \"[LSP] json via js=$JS\" >&2; "
                 + "  node \"$JS\" --stdio; "
                 + "else "
                 + "  echo \"[LSP] jsonServerMain.js / bin missing\" >&2; exit 1; "
                 + "fi";
        }

        // clangd — real ELF under $PREFIX/bin; must run via linker (targetSdk>28)
        if (s.startsWith("clangd") || s.matches("(?s).*\\bclangd\\b.*")) {
            String clangd = prefix + "/bin/clangd";
            // Keep user flags after the binary name
            String flags = s.replaceFirst("^clangd\\s*", "").trim();
            return "if [ -n \"$MSCODE_LINKER\" ] && [ -f \"" + clangd + "\" ]; then "
                 + "\"$MSCODE_LINKER\" \"" + clangd + "\" " + flags + "; "
                 + "else "
                 + "clangd " + flags + "; "
                 + "fi";
        }

        // Eclipse JDT LS — wrapper at $PREFIX/bin/jdtls-mscode (shell script).
        // Ensures PREFIX + MSCODE_LINKER are set; wrapper itself runs java via elf/linker.
        if (s.contains("jdtls-mscode") || s.contains("jdtls")) {
            String wrap = prefix + "/bin/jdtls-mscode";
            return "export PREFIX=\"" + prefix + "\"; "
                 + "if [ -z \"$MSCODE_LINKER\" ]; then "
                 + "  MSCODE_LINKER=/system/bin/linker64; "
                 + "  [ -x \"$MSCODE_LINKER\" ] || MSCODE_LINKER=/system/bin/linker; "
                 + "  export MSCODE_LINKER; "
                 + "fi; "
                 + "if [ -f \"" + wrap + "\" ]; then "
                 + "  sh \"" + wrap + "\"; "
                 + "else "
                 + "  echo \"[LSP] jdtls-mscode missing at " + wrap + " — open a .java file to trigger install\" >&2; "
                 + "  exit 1; "
                 + "fi";
        }

        return s;
    }

    public boolean stopProcessServer(int port) {
        ProcessServer server = processServers.remove(port);
        if (server == null) {
            emitLog("stopProcessServer: no server on port " + port);
            return false;
        }
        server.forceStop();
        emitLog("🛑 ProcessServer stopped on port " + port);
        return true;
    }

    public void stopAllProcessServers() {
        for (Integer port : processServers.keySet().toArray(new Integer[0])) {
            stopProcessServer(port);
        }
    }

    // ─── Hostname ─────────────────────────────────────────────────────────────

    public void setHostname(String name) throws IOException {
        rootfs.saveHostname(name);
    }

    // ─── WakeLock ─────────────────────────────────────────────────────────────

    public void acquireWakeLock() {
        if (wakeLockHeld) return;
        if (wakeLock == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MsCode:Terminal");
            wakeLock.setReferenceCounted(false);
        }
        wakeLock.acquire();
        wakeLockHeld = true;
        emitLog("⚡ WakeLock acquired");
    }

    public void releaseWakeLock() {
        if (wakeLockHeld && wakeLock != null) {
            wakeLock.release();
            wakeLockHeld = false;
            emitLog("💤 WakeLock released");
        }
    }

    public boolean isWakeLockHeld() { return wakeLockHeld; }

    // ─── Notification ─────────────────────────────────────────────────────────

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            // DEFAULT (not LOW) so the ongoing notification stays visible in the shade
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID, "MS Code Terminal",
                NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("Keeps terminal & LSP sessions alive in the background");
            ch.setShowBadge(false);
            getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
    }

    private void updateNotification(String text) {
        // startAsForeground() is defensive and never throws — if FGS is
        // unavailable (quota exhausted etc.) it already falls back to a
        // plain notification internally.
        startAsForeground(text);
    }

    private Notification buildNotification(String text) {
        Intent stopIntent = new Intent(this, TerminalForegroundService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 0, stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent openIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent contentPi = openIntent != null
            ? PendingIntent.getActivity(this, 0, openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
            : null;

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("MS Code Terminal")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_menu_manage)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopPi);

        if (contentPi != null) b.setContentIntent(contentPi);
        return b.build();
    }

    // ─── Helpers ─────────────────────────────────────────────────────────────

    private void cleanupSession(TerminalSession s) {
        if (s == null) return;
        s.running = false;
        if (s.childPid > 0) PtyEngine.sendSignal(s.childPid, 9);
        try { if (s.out != null) s.out.close(); } catch (Exception ignored) {}
        try { if (s.in  != null) s.in.close();  } catch (Exception ignored) {}
        try { if (s.pfd != null) s.pfd.close(); } catch (Exception ignored) {}
        if (s.readThread != null) s.readThread.interrupt();
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096]; int n;
        while ((n = in.read(buf)) != -1) bos.write(buf, 0, n);
        return bos.toByteArray();
    }
}