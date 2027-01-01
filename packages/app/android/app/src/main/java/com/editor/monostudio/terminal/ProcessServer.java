package com.editor.monostudio.terminal;

import com.editor.monostudio.processes.ProcessRecord;
import com.editor.monostudio.processes.ProcessSupervisorManager;
import com.editor.monostudio.processes.SupervisorNative;

import org.java_websocket.WebSocket;
import org.java_websocket.handshake.ClientHandshake;
import org.java_websocket.server.WebSocketServer;

import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

/**
 * Java-side WebSocket server that bridges a process's stdio to WebSocket clients.
 * Spawns children in an isolated setsid() process group and registers them with
 * ProcessSupervisorManager so LSP & DAP servers appear in Process Manager with
 * live RAM/CPU telemetry, stderr logs, and 4-check safe group termination.
 */
public class ProcessServer extends WebSocketServer {

    private final String[] cmd;
    private final Map<String, String> env;
    private final CountDownLatch readyLatch = new CountDownLatch(1);
    private final AtomicReference<Exception> startError = new AtomicReference<>();
    private final AtomicBoolean forceStopped = new AtomicBoolean(false);
    private final Consumer<String> logCallback;
    private final String displayCommand;
    private final String execEnvironment;

    private final ConcurrentLinkedQueue<ConnState> liveConnections = new ConcurrentLinkedQueue<>();

    private static final class ConnState {
        final String supervisorId;
        final SupervisorNative.SpawnHandle nativeHandle;
        final Process fallbackProcess;
        final OutputStream stdin;

        ConnState(String supervisorId, SupervisorNative.SpawnHandle nativeHandle, OutputStream stdin) {
            this.supervisorId = supervisorId;
            this.nativeHandle = nativeHandle;
            this.fallbackProcess = null;
            this.stdin = stdin;
        }

        ConnState(String supervisorId, Process fallbackProcess, OutputStream stdin) {
            this.supervisorId = supervisorId;
            this.nativeHandle = null;
            this.fallbackProcess = fallbackProcess;
            this.stdin = stdin;
        }
    }

    public ProcessServer(int port, String[] cmd, Map<String, String> env) {
        this(port, cmd, env, null, null, "native");
    }

    public ProcessServer(int port, String[] cmd, Map<String, String> env, Consumer<String> logCallback) {
        this(port, cmd, env, logCallback, null, "native");
    }

    public ProcessServer(
            int port,
            String[] cmd,
            Map<String, String> env,
            Consumer<String> logCallback,
            String displayCommand,
            String execEnvironment) {
        super(new InetSocketAddress("127.0.0.1", port));
        this.cmd = cmd;
        this.env = env;
        this.logCallback = logCallback;
        this.displayCommand = displayCommand != null ? displayCommand : Arrays.toString(cmd);
        this.execEnvironment = "proot".equalsIgnoreCase(execEnvironment) || "alpine".equalsIgnoreCase(execEnvironment)
            ? "alpine"
            : "native";
    }

    private void log(String msg) {
        android.util.Log.w("ProcessServer", msg);
        if (logCallback != null) {
            try {
                logCallback.accept(msg);
            } catch (Exception ignored) {}
        }
    }

    /**
     * RFC 6455 close frames are control frames limited to 125 payload bytes
     * (2-byte status code + up to 123 UTF-8 bytes reason). Cap at 120 UTF-8 bytes
     * so oversized error reasons are never silently dropped as 1006 empty closes.
     */
    public static String truncateCloseReason(String reason) {
        if (reason == null) return "bridge closed";
        String sanitized = reason.replace('\r', ' ').replace('\n', ' ').trim();
        if (sanitized.isEmpty()) return "bridge closed";
        byte[] utf8 = sanitized.getBytes(StandardCharsets.UTF_8);
        if (utf8.length <= 120) return sanitized;
        int limit = 117;
        while (limit > 0 && (utf8[limit] & 0xC0) == 0x80) {
            limit--;
        }
        return new String(utf8, 0, limit, StandardCharsets.UTF_8) + "...";
    }

    private static void closeSafely(WebSocket conn, int code, String reason) {
        if (conn == null) return;
        try {
            conn.close(code, truncateCloseReason(reason));
        } catch (Exception ignored) {}
    }

    /**
     * Resolves a host-accessible working directory for supervisor_jni chdir().
     * In proot/alpine mode, HOME="/root" is a virtual guest path inside Alpine rootfs
     * and does not exist on the Android host, so chdir("/root") would fail with EACCES/ENOENT.
     */
    private String resolveHostWorkDir() {
        if (!"alpine".equals(execEnvironment) && env != null) {
            String home = env.get("HOME");
            if (home != null && !home.isEmpty()) {
                File dir = new File(home);
                if (dir.isDirectory() && dir.canExecute()) {
                    return dir.getAbsolutePath();
                }
            }
        }
        return null;
    }

    private static String resolveDisplayCwd(String shellCmd, String fallbackWorkDir) {
        if (shellCmd != null) {
            String trimmed = shellCmd.trim();
            if (trimmed.startsWith("cd ")) {
                String rest = trimmed.substring(3).trim();
                if (rest.startsWith("'")) {
                    int end = rest.indexOf('\'', 1);
                    if (end > 1) return rest.substring(1, end);
                } else if (rest.startsWith("\"")) {
                    int end = rest.indexOf('"', 1);
                    if (end > 1) return rest.substring(1, end);
                } else {
                    int sp = rest.indexOf(' ');
                    return sp > 0 ? rest.substring(0, sp) : rest;
                }
            }
        }
        return fallbackWorkDir != null ? fallbackWorkDir : "";
    }

    public static int findFreePort() throws Exception {
        try (ServerSocket s = new ServerSocket(0)) {
            return s.getLocalPort();
        }
    }

    public void startAndAwait() throws Exception {
        start();
        readyLatch.await();
        Exception err = startError.get();
        if (err != null) throw err;
    }

    public void forceStop() {
        if (!forceStopped.compareAndSet(false, true)) return;

        ConnState st;
        while ((st = liveConnections.poll()) != null) {
            destroyConnState(st, true);
        }

        try {
            for (WebSocket c : getConnections()) {
                try { c.close(1001, "forceStop"); } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {}

        new Thread(() -> {
            try { stop(); } catch (Exception ignored) {}
        }, "lsp-force-stop").start();
    }

    private static void destroyConnState(ConnState st, boolean markStopped) {
        if (st == null) return;
        ProcessSupervisorManager mgr = ProcessSupervisorManager.getInstance();
        if (st.nativeHandle != null) {
            try {
                if (st.supervisorId != null) {
                    mgr.signalProcess(st.supervisorId, "SIGTERM");
                    Thread.sleep(150);
                    ProcessRecord rec = mgr.getRecord(st.supervisorId);
                    if (rec != null && rec.isActive()) {
                        mgr.signalProcess(st.supervisorId, "SIGKILL");
                    }
                }
            } catch (Throwable ignored) {}
            st.nativeHandle.closeStreamsQuietly();
            if (markStopped && st.supervisorId != null) {
                mgr.markExternalExited(st.supervisorId, 0, 9);
            }
            return;
        }
        Process p = st.fallbackProcess;
        if (p != null) {
            try {
                p.destroy();
                if (p.isAlive()) {
                    try { Thread.sleep(150); } catch (InterruptedException ignored) {}
                    if (p.isAlive()) p.destroyForcibly();
                }
            } catch (Exception ignored) {}
        }
        if (markStopped && st.supervisorId != null) {
            mgr.markExternalExited(st.supervisorId, 0, 9);
        }
    }

    private static String inferBinaryName(String shellCmd, String defaultName) {
        if (shellCmd == null || shellCmd.trim().isEmpty()) return defaultName;
        String lower = shellCmd.toLowerCase();
        String[] known = {
            "typescript-language-server", "pyright-langserver", "pylsp", "clangd",
            "rust-analyzer", "intelephense", "phpactor", "bash-language-server",
            "vscode-html-language-server", "vscode-css-language-server",
            "vscode-json-language-server", "dart", "debugpy", "js-debug",
            "lldb-dap", "lldb-vscode", "mono-node-debug"
        };
        for (String k : known) {
            if (lower.contains(k)) return k;
        }
        String[] tokens = shellCmd.trim().split("\\s+");
        boolean skipNext = false;
        for (String t : tokens) {
            if (skipNext) {
                skipNext = false;
                continue;
            }
            if ("cd".equals(t)) {
                skipNext = true;
                continue;
            }
            if ("exec".equals(t) || "&&".equals(t) || ";".equals(t) || "export".equals(t) || t.contains("=")) {
                continue;
            }
            String clean = t.replace("'", "").replace("\"", "");
            int sl = clean.lastIndexOf('/');
            return sl >= 0 ? clean.substring(sl + 1) : clean;
        }
        return defaultName;
    }

    @Override
    public void onStart() {
        readyLatch.countDown();
    }

    @Override
    public void onError(WebSocket conn, Exception ex) {
        if (conn == null) {
            startError.set(ex);
            readyLatch.countDown();
        }
        log("[LSP] WebSocket onError: " + (ex != null ? ex.getMessage() : "null"));
    }

    @Override
    public void onOpen(WebSocket conn, ClientHandshake handshake) {
        if (forceStopped.get()) {
            closeSafely(conn, 1001, "server stopping");
            return;
        }
        try {
            log("[LSP] client connected — spawning process…");
            log("[LSP] cmd: " + Arrays.toString(cmd));

            String lowerCmd = displayCommand.toLowerCase();
            boolean isDap = lowerCmd.contains("debugpy")
                || lowerCmd.contains("dap")
                || lowerCmd.contains("lldb")
                || lowerCmd.contains("js-debug")
                || lowerCmd.contains("mono-node-debug")
                || lowerCmd.contains("node-debug");
            String category = isDap ? "DAP" : "LSP";
            String binName = inferBinaryName(displayCommand, isDap ? "dap-adapter" : "language-server");
            String supervisorId = (isDap ? "dap_" : "lsp_") + getPort() + "_" + System.currentTimeMillis();

            ProcessSupervisorManager mgr = ProcessSupervisorManager.getInstance();
            final InputStream stdout;
            final InputStream stderr;
            final OutputStream stdin;
            final ConnState state;
            final SupervisorNative.SpawnHandle nativeHandle;
            final Process fallbackProc;

            if (SupervisorNative.isLoaded()) {
                String hostWorkDir = resolveHostWorkDir();
                String displayCwd = resolveDisplayCwd(displayCommand, hostWorkDir);
                nativeHandle = SupervisorNative.spawnSetsid(cmd, env, hostWorkDir);
                fallbackProc = null;
                stdout = nativeHandle.stdout;
                stderr = nativeHandle.stderr;
                stdin = nativeHandle.stdin;
                state = new ConnState(supervisorId, nativeHandle, stdin);
                mgr.registerExternalProcess(
                    supervisorId,
                    binName,
                    category,
                    execEnvironment,
                    displayCommand,
                    Collections.emptyList(),
                    displayCwd,
                    null,
                    "owner",
                    nativeHandle.pid,
                    nativeHandle.pgid,
                    nativeHandle.startTime,
                    stdin
                );
                log("[LSP] process started (setsid pid=" + nativeHandle.pid + ")");
            } else {
                nativeHandle = null;
                ProcessBuilder pb = new ProcessBuilder(cmd);
                pb.environment().clear();
                if (env != null) {
                    pb.environment().putAll(env);
                }
                fallbackProc = pb.redirectErrorStream(false).start();
                stdout = fallbackProc.getInputStream();
                stderr = fallbackProc.getErrorStream();
                stdin = fallbackProc.getOutputStream();
                state = new ConnState(supervisorId, fallbackProc, stdin);
                mgr.registerExternalProcess(
                    supervisorId,
                    binName,
                    category,
                    execEnvironment,
                    displayCommand,
                    Collections.emptyList(),
                    resolveDisplayCwd(displayCommand, ""),
                    null,
                    "owner",
                    -1,
                    -1,
                    0L,
                    stdin
                );
                log("[LSP] process started (alive=" + fallbackProc.isAlive() + ")");
            }

            liveConnections.add(state);
            conn.setAttachment(state);

            final AtomicReference<String> lastStderr = new AtomicReference<>("");
            final AtomicInteger exitCodeRef = new AtomicInteger(-1);
            final CountDownLatch exitLatch = new CountDownLatch(1);

            // Drain stderr → log bridge (Output panel / onLog) & Process Manager log ring buffer
            Thread errThread = new Thread(() -> {
                try {
                    byte[] buf = new byte[4096];
                    int len;
                    while ((len = stderr.read(buf)) != -1) {
                        if (forceStopped.get()) break;
                        String chunk = new String(buf, 0, len, StandardCharsets.UTF_8);
                        mgr.appendExternalLog(supervisorId, chunk);
                        for (String line : chunk.split("\n", -1)) {
                            String trimmedLine = line.trim();
                            if (!trimmedLine.isEmpty()) {
                                lastStderr.set(trimmedLine);
                                log("[LSP-stderr] " + line);
                            }
                        }
                    }
                } catch (Exception e) {
                    log("[LSP-stderr] reader ended: " + e.getMessage());
                }
            }, "lsp-stderr-reader");
            errThread.start();

            // Exit code watcher
            new Thread(() -> {
                try {
                    int code;
                    int sig = 0;
                    if (nativeHandle != null) {
                        SupervisorNative.WaitResult wr = SupervisorNative.waitPid(nativeHandle.pid);
                        code = wr.exitCode;
                        sig = wr.signaled ? wr.signal : 0;
                    } else {
                        code = fallbackProc.waitFor();
                    }
                    exitCodeRef.set(code);
                    exitLatch.countDown();
                    mgr.markExternalExited(supervisorId, code, sig);
                    log("[LSP] process exited with code " + code
                        + (code == 0 ? "" : " (non-zero → check typescript / node path)"));
                } catch (InterruptedException e) {
                    exitLatch.countDown();
                    log("[LSP] exit waiter interrupted");
                }
            }, "lsp-exit-waiter").start();

            final AtomicBoolean firstStdout = new AtomicBoolean(true);
            new Thread(() -> {
                try {
                    byte[] buf = new byte[8192];
                    int len;
                    while ((len = stdout.read(buf)) != -1) {
                        if (forceStopped.get()) break;
                        if (firstStdout.compareAndSet(true, false)) {
                            log("[LSP-stdout] first chunk " + len + " bytes"
                                + " (Content-Length frame expected)");
                        }
                        conn.send(ByteBuffer.wrap(buf, 0, len));
                    }
                    log("[LSP-stdout] EOF — process closed stdout");
                } catch (Exception e) {
                    log("[LSP-stdout] reader error: " + e.getMessage());
                }
                try { errThread.join(150); } catch (InterruptedException ignored) {}
                try { exitLatch.await(150, TimeUnit.MILLISECONDS); } catch (InterruptedException ignored) {}
                int code = exitCodeRef.get();
                String errTail = lastStderr.get();
                if (code != 0 && code != -1) {
                    String detail = (errTail != null && !errTail.isEmpty())
                        ? ("exit " + code + ": " + errTail)
                        : ("process exited with code " + code);
                    closeSafely(conn, 1011, detail);
                } else if (firstStdout.get() && errTail != null && !errTail.isEmpty()) {
                    closeSafely(conn, 1011, errTail);
                } else {
                    closeSafely(conn, 1000, "process exited");
                }
            }, "lsp-stdout-reader").start();

        } catch (Exception e) {
            log("[LSP] Failed to start process: " + e.getMessage());
            closeSafely(conn, 1011, "Failed to start process: " + e.getMessage());
        }
    }

    @Override
    public void onMessage(WebSocket conn, ByteBuffer msg) {
        try {
            ConnState state = conn.getAttachment();
            if (state != null) {
                byte[] data = new byte[msg.remaining()];
                msg.get(data);
                state.stdin.write(data);
                state.stdin.flush();
            }
        } catch (Exception e) {
            log("[LSP] stdin write (binary) failed: " + e.getMessage());
        }
    }

    @Override
    public void onMessage(WebSocket conn, String message) {
        try {
            ConnState state = conn.getAttachment();
            if (state != null) {
                if (message != null && message.contains("\"method\":\"initialize\"")) {
                    log("[LSP-stdin] initialize request received (" + message.length() + " chars)");
                }
                state.stdin.write(message.getBytes(StandardCharsets.UTF_8));
                state.stdin.flush();
            }
        } catch (Exception e) {
            log("[LSP] stdin write (text) failed: " + e.getMessage());
        }
    }

    @Override
    public void onClose(WebSocket conn, int code, String reason, boolean remote) {
        log("[LSP] client closed code=" + code + " reason=" + reason + " remote=" + remote);
        try {
            ConnState state = conn.getAttachment();
            if (state != null) {
                liveConnections.remove(state);
                destroyConnState(state, true);
            }
        } catch (Exception ignored) {}

        if (!forceStopped.get()) {
            new Thread(() -> {
                try { stop(); } catch (Exception ignored) {}
            }, "lsp-server-stop").start();
        }
    }
}
