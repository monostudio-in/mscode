package com.editor.monostudio.processes;

import android.os.ParcelFileDescriptor;
import android.util.Log;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.Map;

/**
 * JNI bridge to libprocess_supervisor.so.
 * Enforces race-free setsid spawning, getpgid(pid) == pid verification,
 * and 4-check safety-guarded process group signaling (-pgid).
 */
public final class SupervisorNative {

    private static final String TAG = "SupervisorNative";
    private static final boolean LOADED;

    static {
        boolean ok = false;
        try {
            System.loadLibrary("process_supervisor");
            ok = true;
        } catch (UnsatisfiedLinkError e) {
            Log.e(TAG, "Failed to load process_supervisor JNI library", e);
        }
        LOADED = ok;
    }

    private SupervisorNative() {}

    public static boolean isLoaded() {
        return LOADED;
    }

    private static native long nativeGetClockTicks();
    private static native int nativeGetMyPgid();
    private static native int nativeGetMyUid();
    private static native long nativeReadStartTime(int pid);
    private static native long nativeSpawnSetsid(String[] cmd, String[] env, String cwd, int[] outInfo);
    private static native void nativeWaitPid(int pid, int[] outResult);
    private static native void nativeSendGroupSignal(int pid, int pgid, long expectedStartTime, int expectedUid, int signalNum);
    private static native void nativeKillVerifiedSinglePid(int pid, long expectedStartTime, int expectedUid, int signalNum);

    public static long getClockTicks() {
        if (!LOADED) return 100L;
        long v = nativeGetClockTicks();
        return v > 0 ? v : 100L;
    }

    public static int getMyPgid() {
        return LOADED ? nativeGetMyPgid() : -1;
    }

    public static int getMyUid() {
        return LOADED ? nativeGetMyUid() : android.os.Process.myUid();
    }

    public static long readStartTime(int pid) {
        if (!LOADED || pid <= 0) return -1L;
        return nativeReadStartTime(pid);
    }

    public static final class WaitResult {
        public final boolean exited;
        public final boolean signaled;
        public final int exitCode;
        public final int signal;

        WaitResult(boolean exited, boolean signaled, int exitCode, int signal) {
            this.exited = exited;
            this.signaled = signaled;
            this.exitCode = exitCode;
            this.signal = signal;
        }
    }

    public static final class SpawnHandle {
        public final int pid;
        public final int pgid;
        public final long startTime;
        public final ParcelFileDescriptor stdinPfd;
        public final ParcelFileDescriptor stdoutPfd;
        public final ParcelFileDescriptor stderrPfd;
        public final FileOutputStream stdin;
        public final FileInputStream stdout;
        public final FileInputStream stderr;

        SpawnHandle(int pid, int pgid, long startTime, int stdinFd, int stdoutFd, int stderrFd) {
            this.pid = pid;
            this.pgid = pgid;
            this.startTime = startTime;
            this.stdinPfd = ParcelFileDescriptor.adoptFd(stdinFd);
            this.stdoutPfd = ParcelFileDescriptor.adoptFd(stdoutFd);
            this.stderrPfd = ParcelFileDescriptor.adoptFd(stderrFd);
            this.stdin = new FileOutputStream(this.stdinPfd.getFileDescriptor());
            this.stdout = new FileInputStream(this.stdoutPfd.getFileDescriptor());
            this.stderr = new FileInputStream(this.stderrPfd.getFileDescriptor());
        }

        public void closeStreamsQuietly() {
            try { stdin.close(); } catch (IOException ignored) {}
            try { stdout.close(); } catch (IOException ignored) {}
            try { stderr.close(); } catch (IOException ignored) {}
            try { stdinPfd.close(); } catch (IOException ignored) {}
            try { stdoutPfd.close(); } catch (IOException ignored) {}
            try { stderrPfd.close(); } catch (IOException ignored) {}
        }
    }

    public static String[] mapToEnvArray(Map<String, String> envMap) {
        if (envMap == null) return new String[0];
        String[] out = new String[envMap.size()];
        int i = 0;
        for (Map.Entry<String, String> e : envMap.entrySet()) {
            out[i++] = e.getKey() + "=" + (e.getValue() == null ? "" : e.getValue());
        }
        return out;
    }

    public static SpawnHandle spawnSetsid(String[] cmd, Map<String, String> envMap, String cwd) {
        if (!LOADED) {
            throw new IllegalStateException("process_supervisor JNI library is not loaded");
        }
        if (cmd == null || cmd.length == 0) {
            throw new IllegalArgumentException("Command cannot be empty");
        }
        String resolvedExec = resolveExecutablePath(cmd[0], envMap);
        String[] actualCmd = cmd.clone();
        actualCmd[0] = resolvedExec;

        int[] outInfo = new int[5];
        long startTime = nativeSpawnSetsid(actualCmd, mapToEnvArray(envMap), cwd, outInfo);
        return new SpawnHandle(outInfo[0], outInfo[1], startTime, outInfo[2], outInfo[3], outInfo[4]);
    }

    private static String resolveExecutablePath(String bin, Map<String, String> envMap) {
        if (bin == null || bin.isEmpty() || bin.indexOf('/') >= 0) {
            return bin;
        }
        String pathVal = envMap != null ? envMap.get("PATH") : System.getenv("PATH");
        if (pathVal != null) {
            for (String dir : pathVal.split(":")) {
                if (dir == null || dir.isEmpty()) continue;
                File cand = new File(dir, bin);
                if (cand.isFile() && cand.canExecute()) {
                    return cand.getAbsolutePath();
                }
            }
        }
        return bin;
    }

    public static WaitResult waitPid(int pid) {
        if (!LOADED || pid <= 0) {
            return new WaitResult(true, false, -1, 0);
        }
        int[] out = new int[3];
        nativeWaitPid(pid, out);
        return new WaitResult(out[0] == 1, out[0] == 2, out[1], out[2]);
    }

    public static void sendGroupSignal(int pid, int pgid, long expectedStartTime, int expectedUid, int signalNum) {
        if (!LOADED) {
            throw new IllegalStateException("process_supervisor JNI library is not loaded");
        }
        nativeSendGroupSignal(pid, pgid, expectedStartTime, expectedUid, signalNum);
    }

    public static void killVerifiedOrphanPid(int pid, long expectedStartTime, int expectedUid, int signalNum) {
        if (!LOADED) {
            throw new IllegalStateException("process_supervisor JNI library is not loaded");
        }
        nativeKillVerifiedSinglePid(pid, expectedStartTime, expectedUid, signalNum);
    }
}
