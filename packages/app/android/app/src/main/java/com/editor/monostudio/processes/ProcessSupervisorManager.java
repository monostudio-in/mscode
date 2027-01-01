package com.editor.monostudio.processes;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Process;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Unified singleton native process supervisor shared across:
 *   - ProcessSupervisorPlugin (Capacitor bridge for JS & Extensions)
 *   - TerminalForegroundService (PTY terminals, background tasks, notification actions)
 *   - ProcessServer (LSP / DAP WebSocket<->stdio bridges)
 */
public final class ProcessSupervisorManager {

    private static final String TAG = "ProcessSupervisor";

    private static final ProcessSupervisorManager INSTANCE = new ProcessSupervisorManager();

    public static ProcessSupervisorManager getInstance() {
        return INSTANCE;
    }

    public interface SupervisorListener {
        void onStarted(ProcessRecord record);
        void onExited(ProcessRecord record);
        void onLogChunk(String id, String chunk, long offset);
        void onNotificationCountChanged(int importantProcessCount);
    }

    private static final Pattern PORT_PATTERN_ADDR = Pattern.compile(
        "(?:localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::\\]|::1):(\\d{2,5})",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern PORT_PATTERN_VITE = Pattern.compile(
        "Local:\\s+https?://[^:\\s]+:(\\d{2,5})",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern PORT_PATTERN_LISTEN = Pattern.compile(
        "listening\\s+(?:on|at)\\s+[^\\n:]*:(\\d{2,5})",
        Pattern.CASE_INSENSITIVE
    );

    private final ConcurrentHashMap<String, ProcessRecord> records = new ConcurrentHashMap<>();
    private final CopyOnWriteArrayList<SupervisorListener> listeners = new CopyOnWriteArrayList<>();
    private final MetricsCollector collector = new MetricsCollector();

    // Pending batched log chunks flushed every 100ms
    private final ConcurrentHashMap<String, StringBuilder> pendingLogs = new ConcurrentHashMap<>();
    private final ScheduledExecutorService logFlushScheduler =
        Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "proc-log-flush");
            t.setDaemon(true);
            return t;
        });

    private volatile boolean appForegrounded = true;
    private volatile int logBufferBytes = LogRingBuffer.DEFAULT_MAX_BYTES;
    private volatile Context appContext;
    private volatile Runnable stopAllUserTasksHook;

    private ProcessSupervisorManager() {
        logFlushScheduler.scheduleWithFixedDelay(this::flushPendingLogs, 100, 100, TimeUnit.MILLISECONDS);
    }

    public void initContext(Context ctx) {
        if (ctx != null) {
            this.appContext = ctx.getApplicationContext();
        }
    }

    public void setAppForegrounded(boolean fg) {
        this.appForegrounded = fg;
    }

    public boolean isAppForegrounded() {
        if (appForegrounded) return true;
        try {
            ActivityManager.RunningAppProcessInfo info = new ActivityManager.RunningAppProcessInfo();
            ActivityManager.getMyMemoryState(info);
            return info.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND;
        } catch (Throwable ignored) {
            return false;
        }
    }

    public void setStopAllUserTasksHook(Runnable hook) {
        this.stopAllUserTasksHook = hook;
    }

    public void setLogBufferMB(int mb) {
        int clampedMb = Math.max(1, Math.min(16, mb));
        this.logBufferBytes = clampedMb * 1024 * 1024;
        for (ProcessRecord rec : records.values()) {
            rec.logBuffer.setMaxBytes(this.logBufferBytes);
        }
    }

    public void addListener(SupervisorListener l) {
        if (l != null) listeners.addIfAbsent(l);
    }

    public void removeListener(SupervisorListener l) {
        listeners.remove(l);
    }

    public MetricsCollector getCollector() {
        return collector;
    }

    /**
     * Spawns a setsid-isolated pipe process, attaches stdout/stderr ring buffer & port regex watcher,
     * and runs a dedicated waitpid waiter thread.
     */
    public ProcessRecord spawnPipeProcess(
            String id,
            String name,
            String category,
            String environment,
            String displayCommand,
            String[] execCmd,
            List<String> args,
            String cwd,
            Map<String, String> envMap,
            List<String> safeEnvKeys,
            String extensionId,
            String restartable,
            List<Integer> declaredPorts,
            Integer maxRamLimitMB,
            String limitAction) throws Exception {

        String procId = (id != null && !id.isEmpty()) ? id : ("proc_" + UUID.randomUUID().toString().substring(0, 8));
        ProcessRecord rec = new ProcessRecord(
            procId,
            name != null && !name.isEmpty() ? name : "process",
            category != null ? category : "OTHER",
            environment != null ? environment : "native",
            displayCommand != null ? displayCommand : String.join(" ", execCmd),
            args,
            cwd,
            safeEnvKeys,
            extensionId,
            restartable != null ? restartable : "generic",
            maxRamLimitMB,
            limitAction,
            logBufferBytes
        );
        if (declaredPorts != null) {
            rec.declaredPorts.addAll(declaredPorts);
            rec.resolvedPorts = new ArrayList<>(rec.declaredPorts);
            if (!rec.resolvedPorts.isEmpty()) {
                rec.portsSource = "declared";
            }
        }

        // Native setsid() + pgid==pid verified spawn (throws cleanly on ENOENT/setsid fail)
        SupervisorNative.SpawnHandle handle = SupervisorNative.spawnSetsid(execCmd, envMap, cwd);
        rec.pid = handle.pid;
        rec.pgid = handle.pgid;
        rec.startTime = handle.startTime > 0 ? handle.startTime : SupervisorNative.readStartTime(handle.pid);
        rec.spawnHandle = handle;
        rec.status = "running";

        records.put(procId, rec);
        notifyStarted(rec);
        notifyFgsCountChanged();

        startPipeReader(rec, handle.stdout, false);
        startPipeReader(rec, handle.stderr, true);
        startWaiterThread(rec, handle);

        return rec;
    }

    /**
     * Registers an externally managed setsid child (PTY TerminalSession or ProcessServer LSP/DAP child)
     * so Process Manager shows unified status, CPU/RAM metrics, logs, ports, and safe kill control.
     */
    public ProcessRecord registerExternalProcess(
            String id,
            String name,
            String category,
            String environment,
            String command,
            List<String> args,
            String cwd,
            String extensionId,
            String restartable,
            int pid,
            int pgid,
            long startTime,
            OutputStream optionalStdin) {

        String procId = (id != null && !id.isEmpty()) ? id : ("ext_" + UUID.randomUUID().toString().substring(0, 8));
        long resolvedStart = startTime > 0 ? startTime : SupervisorNative.readStartTime(pid);
        ProcessRecord rec = new ProcessRecord(
            procId,
            name != null ? name : "process",
            category != null ? category : "OTHER",
            environment != null ? environment : "native",
            command != null ? command : "",
            args,
            cwd,
            Collections.emptyList(),
            extensionId,
            restartable != null ? restartable : "no",
            null,
            "warn",
            logBufferBytes
        );
        rec.pid = pid;
        rec.pgid = pgid > 0 ? pgid : pid;
        rec.startTime = resolvedStart;
        rec.externalStdin = optionalStdin;
        rec.status = pid > 0 ? "running" : "starting";

        records.put(procId, rec);
        notifyStarted(rec);
        notifyFgsCountChanged();
        return rec;
    }

    public void appendExternalLog(String id, String text) {
        if (id == null || text == null || text.isEmpty()) return;
        ProcessRecord rec = records.get(id);
        if (rec == null) return;
        ingestLogText(rec, text);
    }

    public void markExternalExited(String id, int exitCode, Integer signalNum) {
        ProcessRecord rec = records.get(id);
        if (rec == null || !rec.isActive()) return;
        finalizeExit(rec, exitCode, signalNum != null ? signalNum : 0);
    }

    public void declarePort(String id, int port) {
        if (id == null || port <= 0 || port > 65535) return;
        ProcessRecord rec = records.get(id);
        if (rec == null) return;
        rec.declaredPorts.add(port);
        if (rec.resolvedPorts.isEmpty()) {
            rec.resolvedPorts = new ArrayList<>(rec.declaredPorts);
            rec.portsSource = "declared";
        }
    }

    public void writeStdin(String id, String data) throws IOException {
        ProcessRecord rec = records.get(id);
        if (rec == null || !rec.isActive()) {
            throw new IOException("Process not active: " + id);
        }
        OutputStream os = rec.spawnHandle != null ? rec.spawnHandle.stdin : rec.externalStdin;
        if (os == null) {
            throw new IOException("stdin stream unavailable for: " + id);
        }
        os.write(data.getBytes(StandardCharsets.UTF_8));
        os.flush();
    }

    /**
     * Signals process group (-pgid) via mandatory 4-check native kill guard.
     */
    public void signalProcess(String id, String sigName) throws Exception {
        ProcessRecord rec = records.get(id);
        if (rec == null) {
            throw new IllegalArgumentException("Unknown process id: " + id);
        }
        if (!rec.isActive()) {
            return;
        }
        int sigNum = parseSignalName(sigName);
        if (sigNum == 15 || sigNum == 9 || sigNum == 2) {
            rec.stopRequestedByUser = true;
            if (sigNum == 15) {
                rec.status = "stopping";
            }
        }
        int uid = SupervisorNative.getMyUid();
        SupervisorNative.sendGroupSignal(rec.pid, rec.pgid, rec.startTime, uid, sigNum);
    }

    public void markUnresponsive(String id) {
        ProcessRecord rec = records.get(id);
        if (rec != null && ("stopping".equals(rec.status) || "running".equals(rec.status))) {
            rec.status = "unresponsive";
        }
    }

    public int stopAllUserTasks() {
        int signaled = 0;
        for (ProcessRecord rec : records.values()) {
            if (!rec.isActive()) continue;
            if ("DEV_SERVER".equals(rec.category)
                || "DAP".equals(rec.category)
                || "BUILD_TASK".equals(rec.category)
                || "TOOL".equals(rec.category)) {
                try {
                    signalProcess(rec.id, "SIGTERM");
                    signaled++;
                } catch (Exception e) {
                    Log.w(TAG, "stopAllUserTasks failed for " + rec.id + ": " + e.getMessage());
                }
            }
        }
        if (stopAllUserTasksHook != null) {
            try { stopAllUserTasksHook.run(); } catch (Throwable ignored) {}
        }
        return signaled;
    }

    public int countImportantBackgroundProcesses() {
        int count = 0;
        for (ProcessRecord rec : records.values()) {
            if (!rec.isActive()) continue;
            if ("DEV_SERVER".equals(rec.category)
                || "DAP".equals(rec.category)
                || "BUILD_TASK".equals(rec.category)) {
                count++;
            }
        }
        return count;
    }

    public ProcessRecord getRecord(String id) {
        return records.get(id);
    }

    public List<ProcessRecord> getAllRecords() {
        return new ArrayList<>(records.values());
    }

    public LogRingBuffer.LogSlice getLog(String id, long sinceOffset) {
        ProcessRecord rec = records.get(id);
        if (rec == null) return null;
        return rec.logBuffer.readSince(sinceOffset);
    }

    public JSArray collectMetrics(List<String> ids, Map<Integer, Long> explicitIdentities) {
        List<ProcessRecord> targets = new ArrayList<>();
        if (ids != null && !ids.isEmpty()) {
            for (String id : ids) {
                ProcessRecord rec = records.get(id);
                if (rec != null && rec.isActive() && rec.pid > 0) {
                    targets.add(rec);
                }
            }
        } else {
            for (ProcessRecord rec : records.values()) {
                if (rec.isActive() && rec.pid > 0) {
                    targets.add(rec);
                }
            }
        }
        return collector.collectBatch(targets, explicitIdentities);
    }

    public JSArray scanOrphans(Context ctx) {
        Set<Integer> tracked = new HashSet<>();
        for (ProcessRecord rec : records.values()) {
            if (rec.isActive() && rec.pid > 0) {
                tracked.add(rec.pid);
            }
        }
        return collector.scanOrphans(ctx, tracked);
    }

    public int killOrphans(List<Integer> pids) {
        int killed = 0;
        int uid = SupervisorNative.getMyUid();
        int myPid = Process.myPid();
        int myPgid = SupervisorNative.getMyPgid();

        Set<Integer> tracked = new HashSet<>();
        for (ProcessRecord rec : records.values()) {
            if (rec.isActive() && rec.pid > 0) tracked.add(rec.pid);
        }

        for (Integer pid : pids) {
            if (pid == null || pid <= 1 || pid == myPid || pid == myPgid || tracked.contains(pid)) {
                continue;
            }
            long startTime = SupervisorNative.readStartTime(pid);
            if (startTime <= 0) continue;
            try {
                SupervisorNative.killVerifiedOrphanPid(pid, startTime, uid, 9);
                killed++;
            } catch (Exception e) {
                Log.w(TAG, "killOrphans skipped pid=" + pid + ": " + e.getMessage());
            }
        }
        return killed;
    }

    // ─── Internals ────────────────────────────────────────────────────────────

    private void startPipeReader(ProcessRecord rec, InputStream stream, boolean isStderr) {
        Thread t = new Thread(() -> {
            byte[] buf = new byte[4096];
            try {
                int len;
                while ((len = stream.read(buf)) != -1) {
                    String text = new String(buf, 0, len, StandardCharsets.UTF_8);
                    ingestLogText(rec, text);
                }
            } catch (IOException ignored) {
            }
        }, "proc-io-" + (isStderr ? "err-" : "out-") + rec.id);
        t.setDaemon(true);
        t.start();
    }

    private void ingestLogText(ProcessRecord rec, String text) {
        rec.logBuffer.append(text);
        scanPortsFromText(rec, text);
        pendingLogs.compute(rec.id, (k, sb) -> {
            if (sb == null) sb = new StringBuilder();
            sb.append(text);
            return sb;
        });
    }

    private void scanPortsFromText(ProcessRecord rec, String text) {
        matchPortPattern(PORT_PATTERN_ADDR, text, 1, rec);
        matchPortPattern(PORT_PATTERN_VITE, text, 1, rec);
        matchPortPattern(PORT_PATTERN_LISTEN, text, 1, rec);
    }

    private void matchPortPattern(Pattern pat, String text, int group, ProcessRecord rec) {
        Matcher m = pat.matcher(text);
        while (m.find()) {
            try {
                int p = Integer.parseInt(m.group(group));
                if (p > 0 && p <= 65535) {
                    rec.detectedStdoutPorts.add(p);
                    if (rec.resolvedPorts.isEmpty() || "declared".equals(rec.portsSource)) {
                        Set<Integer> merged = new java.util.LinkedHashSet<>(rec.detectedStdoutPorts);
                        merged.addAll(rec.declaredPorts);
                        rec.resolvedPorts = new ArrayList<>(merged);
                        rec.portsSource = "stdout";
                    }
                }
            } catch (NumberFormatException ignored) {}
        }
    }

    private void startWaiterThread(ProcessRecord rec, SupervisorNative.SpawnHandle handle) {
        Thread waiter = new Thread(() -> {
            try {
                SupervisorNative.WaitResult res = SupervisorNative.waitPid(handle.pid);
                handle.closeStreamsQuietly();
                int code = res.exitCode;
                int sig = res.signaled ? res.signal : 0;
                finalizeExit(rec, code, sig);
            } catch (Throwable t) {
                Log.e(TAG, "Waiter error for " + rec.id, t);
                handle.closeStreamsQuietly();
                finalizeExit(rec, -1, 0);
            }
        }, "proc-wait-" + rec.id);
        waiter.setDaemon(true);
        waiter.start();
    }

    private void finalizeExit(ProcessRecord rec, int exitCode, int signalNum) {
        if (!rec.isActive()) return;
        flushSingleLog(rec.id);

        String sigName = signalName(signalNum);
        rec.exitCode = exitCode;
        rec.exitSignal = sigName;
        rec.exitedAt = System.currentTimeMillis();

        if (rec.stopRequestedByUser) {
            rec.status = (signalNum == 9) ? "killed" : "exited";
        } else if (exitCode == 0 && signalNum == 0) {
            rec.status = "exited";
        } else {
            rec.status = "crashed";
            if (exitCode == 137 && signalNum == 9 && isAppForegrounded()) {
                rec.exitHint = "android-phantom-killer";
            }
        }

        notifyExited(rec);
        notifyFgsCountChanged();
    }

    private void flushPendingLogs() {
        for (String id : new ArrayList<>(pendingLogs.keySet())) {
            flushSingleLog(id);
        }
    }

    private void flushSingleLog(String id) {
        StringBuilder sb = pendingLogs.remove(id);
        if (sb == null || sb.length() == 0) return;
        ProcessRecord rec = records.get(id);
        long offset = rec != null ? rec.logBuffer.getTailOffset() : 0L;
        String chunk = sb.toString();
        for (SupervisorListener l : listeners) {
            try {
                l.onLogChunk(id, chunk, offset);
            } catch (Throwable ignored) {}
        }
    }

    private void notifyStarted(ProcessRecord rec) {
        for (SupervisorListener l : listeners) {
            try { l.onStarted(rec); } catch (Throwable ignored) {}
        }
    }

    private void notifyExited(ProcessRecord rec) {
        for (SupervisorListener l : listeners) {
            try { l.onExited(rec); } catch (Throwable ignored) {}
        }
    }

    private void notifyFgsCountChanged() {
        int count = countImportantBackgroundProcesses();
        for (SupervisorListener l : listeners) {
            try { l.onNotificationCountChanged(count); } catch (Throwable ignored) {}
        }
    }

    private static int parseSignalName(String sigName) {
        if (sigName == null) return 15;
        String up = sigName.trim().toUpperCase();
        switch (up) {
            case "SIGINT":
            case "INT":
            case "2":
                return 2;
            case "SIGKILL":
            case "KILL":
            case "9":
                return 9;
            case "SIGTERM":
            case "TERM":
            case "15":
            default:
                return 15;
        }
    }

    private static String signalName(int sigNum) {
        switch (sigNum) {
            case 2: return "SIGINT";
            case 9: return "SIGKILL";
            case 15: return "SIGTERM";
            default: return sigNum > 0 ? ("SIG" + sigNum) : null;
        }
    }
}
