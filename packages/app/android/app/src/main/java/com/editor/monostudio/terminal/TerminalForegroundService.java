package com.editor.monostudio.terminal;

import android.app.Service;
import android.content.Intent;
import android.os.Binder;
import android.os.IBinder;
import android.util.Log;

import com.editor.monostudio.processes.ProcessRecord;
import com.editor.monostudio.processes.ProcessSupervisorManager;
import com.editor.monostudio.processes.SupervisorNative;
import com.editor.monostudio.terminal.common.TerminalDataCleaner;
import com.editor.monostudio.terminal.common.TerminalNotificationHelper;
import com.editor.monostudio.terminal.native_termux.NativeLspCommandRewriter;
import com.editor.monostudio.terminal.proot.ProotLspCommandRewriter;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Android Foreground Service that owns all terminal sessions, background processes,
 * and WebSocket<->stdio LSP ProcessServers.
 *
 * Delegates backend-specific logic cleanly to:
 *  - {@link com.editor.monostudio.terminal.common.TerminalNotificationHelper} (FGS notifications + WakeLock)
 *  - {@link com.editor.monostudio.terminal.common.TerminalDataCleaner} (package listing + cleanup)
 *  - {@link com.editor.monostudio.terminal.native_termux.NativeLspCommandRewriter} (Native Termux LSPs)
 *  - {@link com.editor.monostudio.terminal.proot.ProotLspCommandRewriter} (Alpine proot LSPs)
 */
public class TerminalForegroundService extends Service {

    private static final String TAG = "TerminalService";

    public static final String ACTION_STOP = "com.editor.monostudio.terminal.STOP";
    public static final String ACTION_STOP_TASKS = "com.editor.monostudio.terminal.STOP_TASKS";

    public class LocalBinder extends Binder {
        public TerminalForegroundService getService() {
            return TerminalForegroundService.this;
        }
    }

    private final IBinder binder = new LocalBinder();

    @Override
    public IBinder onBind(Intent intent) {
        return binder;
    }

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

    // ─── State ────────────────────────────────────────────────────────────────

    private static final class SupervisorBgHandle {
        final int pid;
        final int pgid;
        final long startTime;
        volatile boolean stopped;

        SupervisorBgHandle(int pid, int pgid, long startTime) {
            this.pid = pid;
            this.pgid = pgid > 0 ? pgid : pid;
            this.startTime = startTime > 0 ? startTime : SupervisorNative.readStartTime(pid);
        }
    }

    private final ConcurrentHashMap<String, TerminalSession> sessions = new ConcurrentHashMap<>();
    private final Map<String, Process> backgroundProcesses = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, SupervisorBgHandle> supervisorBgHandles = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Integer, ProcessServer> processServers = new ConcurrentHashMap<>();

    private final Object rootfsLock = new Object();

    private RootfsManager rootfs;
    private TerminalCommandBuilder nativeBuilder;
    private ProotCommandBuilder prootBuilder;
    private InitScriptWriter scriptWriter;
    private TerminalNotificationHelper notifHelper;

    private final ProcessSupervisorManager.SupervisorListener fgsCountListener =
        new ProcessSupervisorManager.SupervisorListener() {
            @Override public void onStarted(ProcessRecord record) {}
            @Override public void onExited(ProcessRecord record) {}
            @Override public void onLogChunk(String id, String chunk, long offset) {}
            @Override
            public void onNotificationCountChanged(int importantProcessCount) {
                updateForegroundNotification();
            }
        };

    // ─── Lifecycle ────────────────────────────────────────────────────────────

    @Override
    public void onCreate() {
        super.onCreate();
        rootfs = new RootfsManager(this);
        scriptWriter = new InitScriptWriter(rootfs);
        notifHelper = new TerminalNotificationHelper(this);
        notifHelper.createChannel();
        ProcessSupervisorManager mgr = ProcessSupervisorManager.getInstance();
        mgr.initContext(this);
        mgr.addListener(fgsCountListener);
        mgr.setStopAllUserTasksHook(() -> {
            for (String bgId : new ArrayList<>(backgroundProcesses.keySet())) {
                killBackgroundProcess(bgId);
            }
            for (String supBgId : new ArrayList<>(supervisorBgHandles.keySet())) {
                killBackgroundProcess(supBgId);
            }
        });
        updateForegroundNotification();
        emitLog("TerminalForegroundService started (native + Termux bootstrap mode)");
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (intent != null && ACTION_STOP_TASKS.equals(intent.getAction())) {
            ProcessSupervisorManager.getInstance().stopAllUserTasks();
            updateForegroundNotification();
            return START_STICKY;
        }
        updateForegroundNotification();
        return START_STICKY;
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        Log.w(TAG, "FGS time limit reached (type=" + fgsType + ") — releasing foreground state");
        notifHelper.onForegroundTimeout();
    }

    @Override
    public void onDestroy() {
        ProcessSupervisorManager.getInstance().removeListener(fgsCountListener);
        for (TerminalSession s : sessions.values()) cleanupSession(s);
        sessions.clear();
        stopAllProcessServers();
        releaseWakeLock();
        super.onDestroy();
    }

    private void updateForegroundNotification() {
        if (notifHelper == null) return;
        int n = sessions.size();
        int important = ProcessSupervisorManager.getInstance().countImportantBackgroundProcesses();
        String msg;
        if (important > 0 && n > 0) {
            msg = important + " task(s) · " + n + " terminal(s)";
        } else if (important > 0) {
            msg = important + " active background task" + (important == 1 ? "" : "s");
        } else if (n > 0) {
            msg = "Terminal running — " + n + " session" + (n == 1 ? "" : "s");
        } else {
            msg = "Terminal ready";
        }
        notifHelper.startOrUpdateForeground(msg, important);
    }

    // ─── Setup & Package Management ───────────────────────────────────────────

    public boolean isRootfsReady() {
        return rootfs.isRootfsReady();
    }

    public boolean isBootstrapReady() {
        return rootfs.isBootstrapReady();
    }

    public String getPrefixPath() {
        return rootfs.getPrefixPath();
    }

    public void initBuilder(String nativeLibDir) {
        this.nativeBuilder = new TerminalCommandBuilder(rootfs, nativeLibDir);
        this.prootBuilder = new ProotCommandBuilder(rootfs, nativeLibDir);
    }

    public void ensureSetup(String arch) throws Exception {
        synchronized (rootfsLock) {
            rootfs.ensureNativeBinaries();
            rootfs.ensureBootstrap(arch);
        }
        if (scriptWriter != null) {
            try {
                scriptWriter.writeSharedEnv();
            } catch (Exception e) {
                emitLog("mscode_env.sh write: " + e.getMessage());
            }
        }
    }

    public String pkgInstall(List<String> packages, String arch) throws Exception {
        return pkgInstall(packages, arch, false);
    }

    public String pkgInstall(List<String> packages, String arch, boolean forceReinstall) throws Exception {
        synchronized (rootfsLock) {
            if (!rootfs.isBootstrapReady()) {
                rootfs.ensureBootstrap(arch);
            }
        }
        PkgInstaller installer = new PkgInstaller(rootfs, arch);
        String result = installer.install(packages, forceReinstall, msg -> emitLog("[pkg] " + msg));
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

    public List<String> pkgListInstalled() {
        PkgInstaller installer = new PkgInstaller(rootfs, "aarch64");
        return installer.listInstalled();
    }

    public List<String> listTerminalPackages(String execType) {
        return TerminalDataCleaner.listPackages(rootfs, execType);
    }

    public String clearTerminalData(String execType, List<String> packages) throws Exception {
        return TerminalDataCleaner.clearData(
            rootfs,
            execType,
            packages,
            () -> killAllSessionsOfType(execType),
            this::emitLog
        );
    }

    // ─── Interactive PTY Sessions ─────────────────────────────────────────────

    public void startSession(String sessionId, String projectPath,
                             String type, String arch,
                             int rows, int cols) throws Exception {
        startSession(sessionId, projectPath, type, arch, rows, cols, "native");
    }

    public void startSession(String sessionId, String projectPath,
                             String type, String arch,
                             int rows, int cols, String execType) throws Exception {
        if (sessions.containsKey(sessionId)) {
            throw new IllegalStateException("Session '" + sessionId + "' already exists");
        }
        if (nativeBuilder == null || prootBuilder == null) {
            throw new IllegalStateException("Builder not initialised — call initBuilder() first");
        }

        String mode = "proot".equals(execType) ? "proot" : "native";
        String[] cmd;
        String[] env;
        String cwd;
        String initPath = rootfs.getFilesDir() + "/init_" + sessionId + ".sh";
        String workDir;

        if ("proot".equals(mode)) {
            synchronized (rootfsLock) {
                rootfs.ensureBinaries(arch);
                rootfs.ensureRootfs(arch);
                rootfs.ensureTmpDir();
                //noinspection ResultOfMethodCallIgnored
                new File(rootfs.getRootfsPath(), "tmp").mkdirs();
            }
            cwd = (projectPath != null && new File(projectPath).isDirectory()) ? projectPath : "/root";
            scriptWriter.writeProot(initPath, cwd);
            cmd = prootBuilder.buildSessionCommand(initPath);
            env = prootBuilder.buildSessionEnv();
            workDir = rootfs.getFilesDir();
            emitLog("🚀 Starting [" + sessionId + "] PROOT Alpine " + type
                + " rootfs=" + rootfs.getRootfsPath() + " → " + cwd);
        } else {
            synchronized (rootfsLock) {
                rootfs.ensureNativeBinaries();
                try {
                    if (!rootfs.isBootstrapReady()) {
                        rootfs.ensureBootstrap(arch);
                    }
                } catch (Exception e) {
                    emitLog("Bootstrap not ready yet: " + e.getMessage() + " (shell still works with toybox)");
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
                + " PREFIX=" + rootfs.getPrefixPath() + " → " + cwd);
        }

        TerminalSession session = new TerminalSession(sessionId);
        session.type = type;
        session.execType = mode;
        sessions.put(sessionId, session);

        int[] pids = new int[1];
        session.ptyFd = PtyEngine.createSubprocess(cmd, env, workDir, pids, rows, cols);
        if (session.ptyFd < 0) {
            sessions.remove(sessionId);
            scriptWriter.cleanup(initPath);
            throw new RuntimeException("PTY subprocess creation failed");
        }

        session.childPid = pids[0];
        session.pfd = android.os.ParcelFileDescriptor.adoptFd(session.ptyFd);
        session.out = new FileOutputStream(session.pfd.getFileDescriptor());
        session.in = new FileInputStream(session.pfd.getFileDescriptor());
        session.running = true;

        emitLog("🟢 [" + sessionId + "] pid=" + session.childPid);
        updateForegroundNotification();
        acquireWakeLock();

        final ProcessSupervisorManager supMgr = ProcessSupervisorManager.getInstance();
        supMgr.registerExternalProcess(
            sessionId,
            "proot".equals(mode) ? "sh (Alpine)" : "sh (Native)",
            "TERMINAL",
            "proot".equals(mode) ? "alpine" : "native",
            "proot".equals(mode) ? "proot sh" : (nativeBuilder.usesBash() ? "bash -i" : "sh -i"),
            java.util.Collections.emptyList(),
            cwd,
            null,
            "no",
            session.childPid,
            session.childPid, // pty_helper calls setsid(), so pgid == childPid
            SupervisorNative.readStartTime(session.childPid),
            session.out
        );

        final String sid = sessionId;
        session.readThread = new Thread(() -> {
            try {
                byte[] buf = new byte[4096];
                int n;
                while (session.running && (n = session.in.read(buf)) != -1) {
                    String chunk = new String(buf, 0, n, StandardCharsets.UTF_8);
                    supMgr.appendExternalLog(sid, chunk);
                    emit(sid, chunk);
                }
            } catch (Exception ignored) {
            } finally {
                session.running = false;
                scriptWriter.cleanup(initPath);
                int exitCode = PtyEngine.waitForChild(session.childPid);
                supMgr.markExternalExited(sid, exitCode, null);
                emitExit(sid, exitCode);
                sessions.remove(sid);
                if (sessions.isEmpty()) {
                    releaseWakeLock();
                }
                updateForegroundNotification();
            }
        }, "pty-read-" + sessionId);
        session.readThread.setDaemon(true);
        session.readThread.start();
    }

    public void write(String sessionId, String data) throws IOException {
        TerminalSession s = sessions.get(sessionId);
        if (s == null || !s.running) return;
        s.out.write(data.getBytes(StandardCharsets.UTF_8));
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
        ProcessSupervisorManager.getInstance().markExternalExited(sessionId, 0, 9);
        if (sessions.isEmpty()) {
            releaseWakeLock();
        }
        updateForegroundNotification();
    }

    public int killAllSessionsOfType(String execType) {
        if (execType == null || execType.isEmpty()) return 0;
        ArrayList<String> ids = new ArrayList<>();
        for (TerminalSession s : sessions.values()) {
            if (s != null && execType.equals(s.execType)) {
                ids.add(s.id);
            }
        }
        for (String id : ids) {
            try { sendInterrupt(id); } catch (Exception ignored) {}
        }
        for (String id : ids) {
            try { closeSession(id); } catch (Exception ignored) {}
        }
        if ("native".equals(execType)) {
            try {
                for (String bgId : new ArrayList<>(backgroundProcesses.keySet())) {
                    killBackgroundProcess(bgId);
                }
            } catch (Exception ignored) {}
            try {
                stopAllProcessServers();
            } catch (Exception ignored) {}
        }
        emitLog("killAllSessionsOfType(" + execType + ") closed " + ids.size() + " session(s)");
        return ids.size();
    }

    public List<String> getActiveExecTypes() {
        java.util.LinkedHashSet<String> set = new java.util.LinkedHashSet<>();
        for (TerminalSession s : sessions.values()) {
            if (s != null && s.running) {
                set.add(s.execType != null ? s.execType : "native");
            }
        }
        return new ArrayList<>(set);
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

    // ─── Background Execution ─────────────────────────────────────────────────

    public static class BackgroundResult {
        public final String output;
        public final int exitCode;

        BackgroundResult(String output, int exitCode) {
            this.output = output;
            this.exitCode = exitCode;
        }
    }

    public interface BackgroundStreamListener {
        void onData(String data);
    }

    public interface BackgroundProcessListener {
        void onData(String data);
        void onExit(int exitCode);
    }

    public BackgroundResult backgroundExecute(String command) throws Exception {
        if (nativeBuilder == null) {
            throw new IllegalStateException("Builder not initialised");
        }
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

        Process proc = pb.start();
        byte[] output = readAll(proc.getInputStream());
        int exitCode = proc.waitFor();
        return new BackgroundResult(new String(output, StandardCharsets.UTF_8), exitCode);
    }

    private static String sanitizeTaskDisplayCommand(String rawCmd) {
        if (rawCmd == null) return "";
        String s = rawCmd.trim();
        int idx = s.indexOf("return 127; }; ");
        if (idx >= 0) {
            s = s.substring(idx + "return 127; }; ".length()).trim();
        }
        return s;
    }

    public void streamBackgroundExecute(
            String sessionId, String[] cmd,
            Map<String, String> env, String cwd,
            BackgroundProcessListener listener) {
        streamBackgroundExecute(sessionId, cmd, env, cwd, false, null, null, listener);
    }

    public void streamBackgroundExecute(
            String sessionId, String[] cmd,
            Map<String, String> env, String cwd,
            boolean silent, String customDisplayCommand, String customProcessName,
            BackgroundProcessListener listener) {
        new Thread(() -> {
            final ProcessSupervisorManager supMgr = ProcessSupervisorManager.getInstance();
            try {
                synchronized (rootfsLock) {
                    try { rootfs.ensureNativeBinaries(); } catch (Exception e) {
                        emitLog("bg ensureNativeBinaries: " + e.getMessage());
                    }
                    try {
                        if (scriptWriter != null) scriptWriter.writeSharedEnv();
                    } catch (Exception e) {
                        emitLog("bg writeSharedEnv: " + e.getMessage());
                    }
                }

                File workDir = resolveWorkDir(cwd);
                String envTag = (env != null && "proot".equals(env.get("MSCODE_EXEC_MODE"))) ? "alpine" : "native";
                String fallbackCmd = (cmd != null && cmd.length > 0) ? sanitizeTaskDisplayCommand(cmd[cmd.length - 1]) : sessionId;
                String displayCmd = (customDisplayCommand != null && !customDisplayCommand.trim().isEmpty())
                    ? sanitizeTaskDisplayCommand(customDisplayCommand)
                    : fallbackCmd;
                String procName = (customProcessName != null && !customProcessName.trim().isEmpty())
                    ? customProcessName.trim()
                    : "task";

                if (SupervisorNative.isLoaded()) {
                    SupervisorNative.SpawnHandle handle = SupervisorNative.spawnSetsid(cmd, env, workDir.getAbsolutePath());
                    SupervisorBgHandle bgHandle = new SupervisorBgHandle(handle.pid, handle.pgid, handle.startTime);
                    supervisorBgHandles.put(sessionId, bgHandle);
                    if (!silent) {
                        supMgr.registerExternalProcess(
                            sessionId,
                            procName,
                            "BUILD_TASK",
                            envTag,
                            displayCmd,
                            java.util.Collections.emptyList(),
                            workDir.getAbsolutePath(),
                            null,
                            "generic",
                            handle.pid,
                            handle.pgid,
                            handle.startTime,
                            handle.stdin
                        );
                    }

                    Thread errThread = new Thread(() -> {
                        byte[] buf = new byte[4096];
                        int n;
                        try {
                            while ((n = handle.stderr.read(buf)) != -1) {
                                String s = new String(buf, 0, n, StandardCharsets.UTF_8);
                                if (!silent) supMgr.appendExternalLog(sessionId, s);
                                if (listener != null) listener.onData(s);
                            }
                        } catch (IOException ignored) {}
                    }, "bg-err-" + sessionId);
                    errThread.setDaemon(true);
                    errThread.start();

                    byte[] buf = new byte[4096];
                    int len;
                    while ((len = handle.stdout.read(buf)) != -1) {
                        String s = new String(buf, 0, len, StandardCharsets.UTF_8);
                        if (!silent) supMgr.appendExternalLog(sessionId, s);
                        if (listener != null) listener.onData(s);
                    }
                    try { errThread.join(300); } catch (InterruptedException ignored) {}

                    SupervisorNative.WaitResult wr = SupervisorNative.waitPid(handle.pid);
                    bgHandle.stopped = true;
                    supervisorBgHandles.remove(sessionId);
                    handle.closeStreamsQuietly();
                    if (!silent) supMgr.markExternalExited(sessionId, wr.exitCode, wr.signaled ? wr.signal : null);
                    if (listener != null) listener.onExit(wr.exitCode);
                } else {
                    ProcessBuilder pb = new ProcessBuilder(cmd);
                    pb.environment().clear();
                    if (env != null) pb.environment().putAll(env);
                    pb.directory(workDir);
                    pb.redirectErrorStream(true);

                    Process process = pb.start();
                    backgroundProcesses.put(sessionId, process);

                    InputStream in = process.getInputStream();
                    byte[] buf = new byte[4096];
                    int len;
                    while ((len = in.read(buf)) != -1) {
                        if (listener != null) listener.onData(new String(buf, 0, len, StandardCharsets.UTF_8));
                    }

                    int exitCode = process.waitFor();
                    backgroundProcesses.remove(sessionId);
                    if (listener != null) listener.onExit(exitCode);
                }
            } catch (Exception e) {
                SupervisorBgHandle bgRemoved = supervisorBgHandles.remove(sessionId);
                if (bgRemoved != null) bgRemoved.stopped = true;
                if (!silent) supMgr.markExternalExited(sessionId, -1, null);
                if (listener != null) {
                    listener.onData("\n[Service Error] " + e.getMessage() + "\n");
                    listener.onExit(-1);
                }
                backgroundProcesses.remove(sessionId);
            }
        }, "stream-bg-" + sessionId).start();
    }

    public void killBackgroundProcess(String sessionId) {
        if (sessionId == null) return;
        ProcessSupervisorManager supMgr = ProcessSupervisorManager.getInstance();
        ProcessRecord rec = supMgr.getRecord(sessionId);
        SupervisorBgHandle bgHandle = supervisorBgHandles.get(sessionId);
        if (rec != null && rec.isActive() && rec.pid > 0) {
            new Thread(() -> {
                try {
                    supMgr.signalProcess(sessionId, "SIGTERM");
                    Thread.sleep(150);
                    if (rec.isActive()) {
                        supMgr.signalProcess(sessionId, "SIGKILL");
                    }
                } catch (Throwable ignored) {}
            }, "bg-kill-" + sessionId).start();
        } else if (bgHandle != null && !bgHandle.stopped && bgHandle.pid > 0 && SupervisorNative.isLoaded()) {
            new Thread(() -> {
                try {
                    int uid = SupervisorNative.getMyUid();
                    SupervisorNative.sendGroupSignal(bgHandle.pid, bgHandle.pgid, bgHandle.startTime, uid, 15);
                    Thread.sleep(150);
                    if (!bgHandle.stopped) {
                        SupervisorNative.sendGroupSignal(bgHandle.pid, bgHandle.pgid, bgHandle.startTime, uid, 9);
                    }
                } catch (Throwable ignored) {}
            }, "bg-kill-sup-" + sessionId).start();
        }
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

    // ─── LSP / ProcessServer ──────────────────────────────────────────────────

    @Deprecated
    public int spawnProcessServer(String shellCommand) throws Exception {
        return spawnProcessServer(shellCommand, "native");
    }

    public int spawnProcessServer(String shellCommand, String execType) throws Exception {
        if (nativeBuilder == null || prootBuilder == null) {
            throw new IllegalStateException("Builder not initialised");
        }
        boolean useProot = "proot".equals(execType);

        synchronized (rootfsLock) {
            if (useProot) {
                String arch = android.os.Build.SUPPORTED_ABIS.length > 0
                    ? android.os.Build.SUPPORTED_ABIS[0] : "arm64-v8a";
                if (arch.contains("arm64") || arch.contains("aarch64")) arch = "aarch64";
                else if (arch.contains("armeabi") || arch.contains("arm")) arch = "armhf";
                else if (arch.contains("x86_64")) arch = "x86_64";
                else if (arch.contains("x86")) arch = "x86";
                rootfs.ensureBinaries(arch);
                rootfs.ensureRootfs(arch);
                // Ensure guest tmp dir exists for PROOT_TMP_DIR & /dev/shm bind mount
                //noinspection ResultOfMethodCallIgnored
                new File(rootfs.getRootfsPath(), "tmp").mkdirs();
            } else {
                rootfs.ensureNativeBinaries();
                if (scriptWriter != null) {
                    try {
                        scriptWriter.writeSharedEnv();
                    } catch (Exception e) {
                        emitLog("spawnProcessServer writeSharedEnv: " + e.getMessage());
                    }
                }
            }
        }

        String rewritten;
        String[] cmd;
        Map<String, String> envMap;
        if (useProot) {
            rewritten = ProotLspCommandRewriter.rewrite(shellCommand);
            emitLog("🔌 LSP (proot) raw: " + shellCommand);
            cmd = prootBuilder.buildBackgroundCommand(rewritten);
            envMap = prootBuilder.buildBackgroundEnvMap();
        } else {
            rewritten = NativeLspCommandRewriter.rewrite(shellCommand, rootfs.getPrefixPath());
            emitLog("🔌 LSP (native) raw: " + shellCommand);
            cmd = nativeBuilder.buildBackgroundCommand(rewritten);
            envMap = nativeBuilder.buildBackgroundEnvMap();
        }

        int port = ProcessServer.findFreePort();
        ProcessServer server = new ProcessServer(
            port,
            cmd,
            envMap,
            this::emitLog,
            shellCommand,
            useProot ? "alpine" : "native"
        );
        server.startAndAwait();
        processServers.put(port, server);
        emitLog("🔌 ProcessServer listening on port " + port + " execType=" + execType);
        return port;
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

    // ─── Hostname & WakeLock ──────────────────────────────────────────────────

    public void setHostname(String name) throws IOException {
        rootfs.saveHostname(name);
    }

    public void acquireWakeLock() {
        if (notifHelper.acquireWakeLock()) {
            emitLog("⚡ WakeLock acquired");
        }
    }

    public void releaseWakeLock() {
        if (notifHelper.releaseWakeLock()) {
            emitLog("💤 WakeLock released");
        }
    }

    public boolean isWakeLockHeld() {
        return notifHelper.isWakeLockHeld();
    }

    // ─── Helpers ──────────────────────────────────────────────────────────────

    private File resolveWorkDir(String cwd) {
        if (cwd != null && !cwd.isEmpty() && !cwd.startsWith("content:")) {
            File cand = new File(cwd);
            if (cand.isDirectory()) return cand;
        }
        try {
            File tmp = new File(rootfs.getTmpPath());
            if (!tmp.exists()) {
                //noinspection ResultOfMethodCallIgnored
                tmp.mkdirs();
            }
            if (tmp.isDirectory()) return tmp;
        } catch (Exception ignored) {}
        return new File(rootfs.getHomePath());
    }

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
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) != -1) bos.write(buf, 0, n);
        return bos.toByteArray();
    }
}