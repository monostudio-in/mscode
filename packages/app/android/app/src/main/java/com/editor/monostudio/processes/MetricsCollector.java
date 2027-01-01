package com.editor.monostudio.processes;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Debug;
import android.os.Process;
import android.os.SystemClock;
import android.system.Os;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileReader;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Single-call native /proc metrics collector, port detector, system summary,
 * storage scanner, cache cleaner, and orphan scanner.
 */
public final class MetricsCollector {

    public static final class PrevCpuSample {
        final long startTime;
        final long totalTicks;
        final long wallMs;

        PrevCpuSample(long startTime, long totalTicks, long wallMs) {
            this.startTime = startTime;
            this.totalTicks = totalTicks;
            this.wallMs = wallMs;
        }
    }

    public static final class StatData {
        public char state;
        public int ppid;
        public int pgid;
        public long utime;
        public long stime;
        public long startTime;
        public String comm;
    }

    public static final class PortResult {
        public final List<Integer> ports;
        public final String source; // proc-net | stdout | declared | probe | none

        PortResult(List<Integer> ports, String source) {
            this.ports = ports;
            this.source = source;
        }
    }

    private final ConcurrentHashMap<Integer, PrevCpuSample> prevCpuMap = new ConcurrentHashMap<>();
    private final long clkTck = SupervisorNative.getClockTicks();

    /**
     * Collect metrics for a list of (id, pid, startTime) targets in ONE native bridge call.
     */
    public JSArray collectBatch(List<ProcessRecord> targets, Map<Integer, Long> explicitIdentities) {
        JSArray results = new JSArray();
        if (targets == null || targets.isEmpty()) return results;

        double uptimeSec = readKernelUptimeSeconds();
        long wallNowMs = SystemClock.elapsedRealtime();

        // Parse /proc/net/tcp{,6} once per batch if readable on this OS version
        Map<String, Integer> listeningInodes = readListeningTcpInodes();

        for (ProcessRecord rec : targets) {
            int pid = rec.pid;
            long expectedStart = explicitIdentities != null && explicitIdentities.containsKey(pid)
                ? explicitIdentities.get(pid)
                : rec.startTime;

            JSObject sample = new JSObject();
            sample.put("id", rec.id);
            sample.put("pid", pid);

            if (pid <= 0) {
                sample.put("gone", true);
                results.put(sample);
                continue;
            }

            StatData stat = readProcStat(pid);
            if (stat == null || stat.state == 'Z' || (expectedStart > 0 && stat.startTime != expectedStart)) {
                prevCpuMap.remove(pid);
                sample.put("gone", true);
                results.put(sample);
                continue;
            }

            // Include child process tree (e.g. shell -> node/python, proot -> guest)
            List<Integer> treePids = collectDescendantPids(pid);

            double ramMB = 0.0;
            String ramKind = "pss";
            long totalCpuTicks = stat.utime + stat.stime;

            for (int tpid : treePids) {
                long[] mem = readProcessMemoryKb(tpid);
                if (mem != null) {
                    if (mem[1] == 0) ramKind = "rss";
                    ramMB += mem[0] / 1024.0;
                }
                if (tpid != pid) {
                    StatData cstat = readProcStat(tpid);
                    if (cstat != null && cstat.state != 'Z') {
                        totalCpuTicks += (cstat.utime + cstat.stime);
                    }
                }
            }

            double cpuPercent = 0.0;
            boolean hasPrevCpu = false;
            PrevCpuSample prev = prevCpuMap.get(pid);
            if (prev != null && prev.startTime == stat.startTime) {
                long dtWall = wallNowMs - prev.wallMs;
                long dtTicks = totalCpuTicks - prev.totalTicks;
                if (dtWall > 150 && dtTicks >= 0) {
                    double procSec = ((double) dtTicks) / ((double) clkTck);
                    double wallSec = ((double) dtWall) / 1000.0;
                    cpuPercent = Math.max(0.0, (procSec / wallSec) * 100.0);
                    hasPrevCpu = true;
                }
            }
            prevCpuMap.put(pid, new PrevCpuSample(stat.startTime, totalCpuTicks, wallNowMs));

            double uptimeSeconds = uptimeSec > 0 && stat.startTime > 0
                ? Math.max(0.0, uptimeSec - (((double) stat.startTime) / ((double) clkTck)))
                : 0.0;

            String resolvedName = rec.name;
            if ("proot".equalsIgnoreCase(resolvedName)
                || "libproot.so".equalsIgnoreCase(resolvedName)
                || "sh".equalsIgnoreCase(resolvedName)
                || "bash".equalsIgnoreCase(resolvedName)) {
                String deepest = resolveDeepestChildBinaryName(treePids, rec.environment);
                if (deepest != null && !deepest.isEmpty()) {
                    resolvedName = deepest;
                    rec.name = deepest;
                }
            }

            PortResult portRes = detectPortsForTree(treePids, listeningInodes, rec);
            rec.resolvedPorts = portRes.ports;
            rec.portsSource = portRes.source;

            sample.put("gone", false);
            sample.put("startTime", stat.startTime);
            sample.put("ramMB", Math.round(ramMB * 10.0) / 10.0);
            sample.put("ramKind", ramKind);
            sample.put("cpuPercent", Math.round(cpuPercent * 10.0) / 10.0);
            sample.put("hasCpuSample", hasPrevCpu);
            sample.put("uptimeSeconds", Math.round(uptimeSeconds));
            sample.put("resolvedName", resolvedName);
            sample.put("portsSource", portRes.source);

            JSArray pArr = new JSArray();
            for (Integer p : portRes.ports) pArr.put(p);
            sample.put("ports", pArr);

            results.put(sample);
        }

        return results;
    }

    /**
     * Collect PID tree starting from rootPid (breadth-first up to reasonable bound).
     */
    private List<Integer> collectDescendantPids(int rootPid) {
        List<Integer> out = new ArrayList<>();
        out.add(rootPid);
        File procDir = new File("/proc");
        String[] entries = procDir.list();
        if (entries == null) return out;

        Map<Integer, List<Integer>> childrenByParent = new HashMap<>();
        int myUid = Process.myUid();

        for (String name : entries) {
            if (!isDigits(name)) continue;
            int p;
            try {
                p = Integer.parseInt(name);
            } catch (NumberFormatException ignored) {
                continue;
            }
            if (p <= 1 || p == rootPid) continue;
            Integer uid = readProcRealUid(p);
            if (uid == null || uid != myUid) continue;
            StatData st = readProcStat(p);
            if (st == null || st.state == 'Z') continue;
            childrenByParent.computeIfAbsent(st.ppid, k -> new ArrayList<>()).add(p);
        }

        Set<Integer> visited = new HashSet<>();
        visited.add(rootPid);
        for (int idx = 0; idx < out.size() && out.size() < 64; idx++) {
            int cur = out.get(idx);
            List<Integer> kids = childrenByParent.get(cur);
            if (kids != null) {
                for (int kid : kids) {
                    if (visited.add(kid)) {
                        out.add(kid);
                    }
                }
            }
        }
        return out;
    }

    /**
     * For proot / shell wrappers, resolve deepest child executable basename from /proc/<pid>/cmdline.
     */
    private String resolveDeepestChildBinaryName(List<Integer> treePids, String environment) {
        for (int i = treePids.size() - 1; i >= 0; i--) {
            int pid = treePids.get(i);
            List<String> args = readCmdlineArgs(pid);
            if (args.isEmpty()) continue;
            String arg0 = args.get(0);
            String base = basename(arg0);
            if (base.isEmpty()) continue;
            if ("libproot.so".equals(base) || "proot".equals(base)) {
                // Scan remaining args after -w / -b / flags if single-process cmdline
                continue;
            }
            if ("sh".equals(base) || "dash".equals(base) || "mksh".equals(base) || "bash".equals(base)) {
                // Skip if a deeper non-shell child wasn't already found
                continue;
            }
            if ("linker64".equals(base) || "linker".equals(base)) {
                if (args.size() > 1) {
                    String b2 = basename(args.get(1));
                    if (!b2.isEmpty()) return b2;
                }
                continue;
            }
            return base;
        }
        return null;
    }

    /**
     * Ports fallback chain:
     *   1. /proc/net/tcp{,6} + /proc/<pid>/fd inode match
     *   2. stdout regex matches
     *   3. declared ports (spawnManaged / declarePort)
     *   4. 200ms loopback connect() probe for candidate ports if proc-net unavailable
     */
    private PortResult detectPortsForTree(
            List<Integer> treePids,
            Map<String, Integer> listeningInodes,
            ProcessRecord rec) {

        Set<Integer> procNetPorts = new LinkedHashSet<>();
        if (listeningInodes != null && !listeningInodes.isEmpty()) {
            for (int pid : treePids) {
                File fdDir = new File("/proc/" + pid + "/fd");
                File[] fds = fdDir.listFiles();
                if (fds == null) continue;
                for (File fd : fds) {
                    try {
                        String target = Os.readlink(fd.getAbsolutePath());
                        if (target != null && target.startsWith("socket:[") && target.endsWith("]")) {
                            String inode = target.substring(8, target.length() - 1);
                            Integer port = listeningInodes.get(inode);
                            if (port != null && port > 0 && port <= 65535) {
                                procNetPorts.add(port);
                            }
                        }
                    } catch (Throwable ignored) {}
                }
            }
        }

        if (!procNetPorts.isEmpty()) {
            return new PortResult(sortedList(procNetPorts), "proc-net");
        }

        Set<Integer> stdoutPorts = new LinkedHashSet<>(rec.detectedStdoutPorts);
        Set<Integer> declaredPorts = new LinkedHashSet<>(rec.declaredPorts);

        if (!stdoutPorts.isEmpty() || !declaredPorts.isEmpty()) {
            Set<Integer> candidates = new LinkedHashSet<>();
            candidates.addAll(stdoutPorts);
            candidates.addAll(declaredPorts);

            Set<Integer> probedOpen = new LinkedHashSet<>();
            for (int p : candidates) {
                if (probeLoopbackPort(p)) {
                    probedOpen.add(p);
                }
            }
            if (!probedOpen.isEmpty()) {
                return new PortResult(sortedList(probedOpen), "probe");
            }
            if (!stdoutPorts.isEmpty()) {
                return new PortResult(sortedList(stdoutPorts), "stdout");
            }
            return new PortResult(sortedList(declaredPorts), "declared");
        }

        return new PortResult(Collections.emptyList(), "none");
    }

    private static boolean probeLoopbackPort(int port) {
        if (port <= 0 || port > 65535) return false;
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress("127.0.0.1", port), 200);
            return true;
        } catch (IOException ignored) {
            return false;
        }
    }

    private static Map<String, Integer> readListeningTcpInodes() {
        Map<String, Integer> map = new HashMap<>();
        readProcNetFile("/proc/net/tcp", map);
        readProcNetFile("/proc/net/tcp6", map);
        return map;
    }

    private static void readProcNetFile(String path, Map<String, Integer> out) {
        File f = new File(path);
        if (!f.canRead()) return;
        try (BufferedReader br = new BufferedReader(new FileReader(f))) {
            String line = br.readLine(); // skip header
            while ((line = br.readLine()) != null) {
                String trimmed = line.trim();
                if (trimmed.isEmpty()) continue;
                String[] parts = trimmed.split("\\s+");
                if (parts.length < 10) continue;
                String localAddr = parts[1];
                String st = parts[3];
                String inode = parts[9];
                if (!"0A".equalsIgnoreCase(st)) continue; // TCP_LISTEN
                int colon = localAddr.lastIndexOf(':');
                if (colon < 0) continue;
                try {
                    int port = Integer.parseInt(localAddr.substring(colon + 1), 16);
                    if (port > 0 && port <= 65535 && !"0".equals(inode)) {
                        out.put(inode, port);
                    }
                } catch (NumberFormatException ignored) {}
            }
        } catch (Throwable ignored) {}
    }

    public JSObject getSystemSummary(Context context, double childrenRamMB) {
        ActivityManager am = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
        double appPssMB = 0.0;
        double availableDeviceRamMB = 0.0;
        double deviceTotalRamMB = 0.0;
        double thresholdMB = 0.0;
        boolean lowMemory = false;

        if (am != null) {
            try {
                Debug.MemoryInfo[] infos = am.getProcessMemoryInfo(new int[]{Process.myPid()});
                if (infos != null && infos.length > 0 && infos[0] != null) {
                    appPssMB = infos[0].getTotalPss() / 1024.0;
                }
            } catch (Throwable ignored) {}

            try {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                availableDeviceRamMB = mi.availMem / (1024.0 * 1024.0);
                deviceTotalRamMB = mi.totalMem / (1024.0 * 1024.0);
                thresholdMB = mi.threshold / (1024.0 * 1024.0);
                lowMemory = mi.lowMemory;
            } catch (Throwable ignored) {}
        }

        if (appPssMB <= 0.0) {
            long[] selfMem = readProcessMemoryKb(Process.myPid());
            if (selfMem != null) appPssMB = selfMem[0] / 1024.0;
        }

        double totalAppRamMB = appPssMB + childrenRamMB;

        JSObject out = new JSObject();
        out.put("appPssMB", Math.round(appPssMB * 10.0) / 10.0);
        out.put("childrenMB", Math.round(childrenRamMB * 10.0) / 10.0);
        out.put("totalAppRamMB", Math.round(totalAppRamMB * 10.0) / 10.0);
        out.put("availableDeviceRamMB", Math.round(availableDeviceRamMB * 10.0) / 10.0);
        out.put("deviceTotalRamMB", Math.round(deviceTotalRamMB * 10.0) / 10.0);
        out.put("lowMemoryThresholdMB", Math.round(thresholdMB * 10.0) / 10.0);
        out.put("lowMemory", lowMemory);
        return out;
    }

    public JSObject computeStorageSummary(Context context, AtomicBoolean cancelled) {
        File filesDir = context.getFilesDir();
        File prefixDir = new File(filesDir, "usr");
        File alpineDir = new File(filesDir, "alpine_core");
        File tmpDir = new File(filesDir, "tmp");
        File cacheDir = context.getCacheDir();
        File extCacheDir = context.getExternalCacheDir();

        long prefixBytes = dirSizeBytes(prefixDir, cancelled);
        long alpineBytes = dirSizeBytes(alpineDir, cancelled);
        long cacheBytes = dirSizeBytes(cacheDir, cancelled)
            + dirSizeBytes(tmpDir, cancelled)
            + (extCacheDir != null ? dirSizeBytes(extCacheDir, cancelled) : 0L);

        JSObject out = new JSObject();
        out.put("prefixMB", Math.round((prefixBytes / (1024.0 * 1024.0)) * 10.0) / 10.0);
        out.put("alpineMB", Math.round((alpineBytes / (1024.0 * 1024.0)) * 10.0) / 10.0);
        out.put("cacheMB", Math.round((cacheBytes / (1024.0 * 1024.0)) * 10.0) / 10.0);
        out.put("prefixPath", prefixDir.getAbsolutePath());
        out.put("alpinePath", alpineDir.getAbsolutePath());
        out.put("cachePath", cacheDir.getAbsolutePath());
        out.put("computedAt", System.currentTimeMillis());
        out.put("cancelled", cancelled.get());
        return out;
    }

    public interface ClearProgressCallback {
        void onProgress(String folder, double freedMB, int percent);
    }

    public JSObject clearCacheFolders(
            Context context,
            List<String> targetKeys,
            Set<String> activeCwds,
            AtomicBoolean cancelled,
            ClearProgressCallback progressCb) {
        File filesDir = context.getFilesDir();
        Map<String, File> folders = new java.util.LinkedHashMap<>();
        folders.put("cache", context.getCacheDir());
        folders.put("tmp", new File(filesDir, "tmp"));
        folders.put("npm-cache", new File(filesDir, "home/.npm"));
        folders.put("pip-cache", new File(filesDir, "home/.cache/pip"));
        folders.put("prefix-cache", new File(filesDir, "usr/var/cache"));

        List<String> selected = (targetKeys == null || targetKeys.isEmpty())
            ? new ArrayList<>(folders.keySet())
            : targetKeys;

        long totalFreedBytes = 0L;
        List<String> skipped = new ArrayList<>();
        int count = selected.size();

        for (int i = 0; i < count; i++) {
            if (cancelled.get()) break;
            String key = selected.get(i);
            File dir = folders.get(key);
            if (dir == null || !dir.exists()) continue;

            String abs = dir.getAbsolutePath();
            boolean inUse = false;
            if (activeCwds != null) {
                for (String cwd : activeCwds) {
                    if (cwd != null && !cwd.isEmpty() && (cwd.equals(abs) || cwd.startsWith(abs + "/") || abs.startsWith(cwd + "/"))) {
                        inUse = true;
                        break;
                    }
                }
            }
            if (inUse) {
                skipped.add(key);
                continue;
            }

            long freed = clearContentsKeepRoot(dir, cancelled);
            totalFreedBytes += freed;
            if (progressCb != null) {
                int pct = (int) Math.round(((i + 1) * 100.0) / Math.max(1, count));
                progressCb.onProgress(key, Math.round((totalFreedBytes / (1024.0 * 1024.0)) * 10.0) / 10.0, pct);
            }
        }

        JSObject out = new JSObject();
        out.put("freedMB", Math.round((totalFreedBytes / (1024.0 * 1024.0)) * 10.0) / 10.0);
        out.put("cancelled", cancelled.get());
        JSArray skippedArr = new JSArray();
        for (String s : skipped) skippedArr.put(s);
        out.put("skipped", skippedArr);
        return out;
    }

    /**
     * Scan for leftover processes belonging to our UID, not in current registry,
     * excluding self PID, app/WebView/zygote threads, whose exe/cwd/cmdline points into app paths.
     */
    public JSArray scanOrphans(Context context, Set<Integer> trackedRootPids) {
        JSArray out = new JSArray();
        int myPid = Process.myPid();
        int myPgid = SupervisorNative.getMyPgid();
        int myUid = Process.myUid();

        Set<Integer> trackedTree = new HashSet<>();
        trackedTree.add(myPid);
        for (int root : trackedRootPids) {
            trackedTree.addAll(collectDescendantPids(root));
        }

        String filesDir = context.getFilesDir().getAbsolutePath();
        String prefixDir = new File(filesDir, "usr").getAbsolutePath();
        String alpineDir = new File(filesDir, "alpine_core").getAbsolutePath();
        String pkgName = context.getPackageName();

        File procDir = new File("/proc");
        String[] entries = procDir.list();
        if (entries == null) return out;

        for (String name : entries) {
            if (!isDigits(name)) continue;
            int pid;
            try {
                pid = Integer.parseInt(name);
            } catch (NumberFormatException ignored) {
                continue;
            }
            if (pid <= 1 || trackedTree.contains(pid)) continue;

            Integer uid = readProcRealUid(pid);
            if (uid == null || uid != myUid) continue;

            StatData stat = readProcStat(pid);
            if (stat == null || stat.state == 'Z') continue;
            if (stat.pgid == myPgid && stat.ppid != 1) {
                // Still exclude app threads unless reparented / spawned in filesDir
            }

            List<String> args = readCmdlineArgs(pid);
            String joinedCmd = String.join(" ", args);
            String exe = readSymlink("/proc/" + pid + "/exe");
            String cwd = readSymlink("/proc/" + pid + "/cwd");

            // Exclude self app / webview / zygote child processes
            if (joinedCmd.contains(pkgName) || exe.contains("zygote") || exe.contains("app_process")) {
                continue;
            }

            boolean isAppEnvPath =
                exe.startsWith(filesDir) || exe.startsWith(prefixDir) || exe.startsWith(alpineDir) ||
                cwd.startsWith(filesDir) || cwd.startsWith(prefixDir) || cwd.startsWith(alpineDir) ||
                joinedCmd.contains(filesDir) || joinedCmd.contains("libproot.so") || joinedCmd.contains("libtoybox.so");

            if (!isAppEnvPath) continue;

            boolean orphanParent = (stat.ppid == 1) || !new File("/proc/" + stat.ppid).exists() || !trackedTree.contains(stat.ppid);
            if (!orphanParent) continue;

            long[] mem = readProcessMemoryKb(pid);
            double ramMB = mem != null ? Math.round((mem[0] / 1024.0) * 10.0) / 10.0 : 0.0;

            JSObject item = new JSObject();
            item.put("pid", pid);
            item.put("ppid", stat.ppid);
            item.put("pgid", stat.pgid);
            item.put("startTime", stat.startTime);
            item.put("name", !args.isEmpty() ? basename(args.get(0)) : (stat.comm != null ? stat.comm : "process"));
            item.put("command", joinedCmd);
            item.put("cwd", cwd);
            item.put("ramMB", ramMB);
            out.put(item);
        }

        return out;
    }

    // ─── /proc Parsers ────────────────────────────────────────────────────────

    public static StatData readProcStat(int pid) {
        String raw = readSmallFile("/proc/" + pid + "/stat");
        if (raw == null) return null;
        return parseProcStatLine(raw);
    }

    /**
     * Parses `/proc/<pid>/stat` safely by anchoring at the LAST `)`.
     */
    public static StatData parseProcStatLine(String raw) {
        if (raw == null || raw.isEmpty()) return null;
        int openParen = raw.indexOf('(');
        int closeParen = raw.lastIndexOf(')');
        if (openParen < 0 || closeParen <= openParen) return null;

        StatData data = new StatData();
        data.comm = raw.substring(openParen + 1, closeParen);

        String rest = raw.substring(closeParen + 1).trim();
        if (rest.isEmpty()) return null;
        String[] fields = rest.split("\\s+");
        // After ')':
        //   fields[0] = state (3)
        //   fields[1] = ppid (4)
        //   fields[2] = pgrp (5)
        //   fields[11] = utime (14)
        //   fields[12] = stime (15)
        //   fields[19] = starttime (22)
        if (fields.length <= 19) return null;
        try {
            data.state = fields[0].charAt(0);
            data.ppid = Integer.parseInt(fields[1]);
            data.pgid = Integer.parseInt(fields[2]);
            data.utime = Long.parseLong(fields[11]);
            data.stime = Long.parseLong(fields[12]);
            data.startTime = Long.parseLong(fields[19]);
            return data;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    /**
     * Returns [kb, isPss (1=pss, 0=rss)] or null.
     */
    private static long[] readProcessMemoryKb(int pid) {
        String smaps = readSmallFile("/proc/" + pid + "/smaps_rollup");
        if (smaps != null) {
            long pss = parseKeyValueKb(smaps, "Pss:");
            if (pss >= 0) return new long[]{pss, 1L};
        }
        String status = readSmallFile("/proc/" + pid + "/status");
        if (status != null) {
            long rss = parseKeyValueKb(status, "VmRSS:");
            if (rss >= 0) return new long[]{rss, 0L};
        }
        return null;
    }

    private static long parseKeyValueKb(String text, String prefix) {
        for (String line : text.split("\n")) {
            if (line.startsWith(prefix)) {
                String rest = line.substring(prefix.length()).trim();
                String[] parts = rest.split("\\s+");
                if (parts.length > 0) {
                    try {
                        return Long.parseLong(parts[0]);
                    } catch (NumberFormatException ignored) {}
                }
            }
        }
        return -1L;
    }

    private static Integer readProcRealUid(int pid) {
        String status = readSmallFile("/proc/" + pid + "/status");
        if (status == null) return null;
        for (String line : status.split("\n")) {
            if (line.startsWith("Uid:")) {
                String[] parts = line.substring(4).trim().split("\\s+");
                if (parts.length > 0) {
                    try {
                        return Integer.parseInt(parts[0]);
                    } catch (NumberFormatException ignored) {}
                }
                return null;
            }
        }
        return null;
    }

    private static double readKernelUptimeSeconds() {
        String raw = readSmallFile("/proc/uptime");
        if (raw != null && !raw.isEmpty()) {
            String[] parts = raw.trim().split("\\s+");
            if (parts.length > 0) {
                try {
                    return Double.parseDouble(parts[0]);
                } catch (NumberFormatException ignored) {}
            }
        }
        return SystemClock.elapsedRealtime() / 1000.0;
    }

    private static List<String> readCmdlineArgs(int pid) {
        File f = new File("/proc/" + pid + "/cmdline");
        if (!f.canRead()) return Collections.emptyList();
        try (FileInputStream fis = new FileInputStream(f)) {
            byte[] buf = new byte[4096];
            int n = fis.read(buf);
            if (n <= 0) return Collections.emptyList();
            List<String> out = new ArrayList<>();
            int start = 0;
            for (int i = 0; i < n; i++) {
                if (buf[i] == 0) {
                    if (i > start) {
                        out.add(new String(buf, start, i - start, StandardCharsets.UTF_8));
                    }
                    start = i + 1;
                }
            }
            if (start < n) {
                out.add(new String(buf, start, n - start, StandardCharsets.UTF_8));
            }
            return out;
        } catch (Throwable ignored) {
            return Collections.emptyList();
        }
    }

    private static String readSymlink(String path) {
        try {
            String t = Os.readlink(path);
            return t != null ? t : "";
        } catch (Throwable ignored) {
            return "";
        }
    }

    private static String readSmallFile(String path) {
        File f = new File(path);
        if (!f.exists() || !f.canRead()) return null;
        try (FileInputStream fis = new FileInputStream(f)) {
            byte[] buf = new byte[16384];
            int total = 0;
            int n;
            while (total < buf.length && (n = fis.read(buf, total, buf.length - total)) != -1) {
                total += n;
            }
            return new String(buf, 0, total, StandardCharsets.UTF_8);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static long dirSizeBytes(File f, AtomicBoolean cancelled) {
        if (f == null || !f.exists() || cancelled.get()) return 0L;
        if (f.isFile()) return f.length();
        // Skip following symlinks into /storage or external mounts
        try {
            if (!f.getAbsolutePath().equals(f.getCanonicalPath())) {
                return 0L;
            }
        } catch (IOException ignored) {}
        long sum = 0L;
        File[] children = f.listFiles();
        if (children == null) return 0L;
        for (File child : children) {
            if (cancelled.get()) break;
            sum += dirSizeBytes(child, cancelled);
        }
        return sum;
    }

    private static long clearContentsKeepRoot(File root, AtomicBoolean cancelled) {
        if (root == null || !root.isDirectory() || cancelled.get()) return 0L;
        long freed = 0L;
        File[] children = root.listFiles();
        if (children == null) return 0L;
        for (File child : children) {
            if (cancelled.get()) break;
            if (child.isDirectory()) {
                try {
                    if (!child.getAbsolutePath().equals(child.getCanonicalPath())) continue;
                } catch (IOException ignored) {}
                freed += clearContentsKeepRoot(child, cancelled);
                //noinspection ResultOfMethodCallIgnored
                child.delete();
            } else {
                long len = child.length();
                if (child.delete()) freed += len;
            }
        }
        return freed;
    }

    private static boolean isDigits(String s) {
        if (s == null || s.isEmpty()) return false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < '0' || c > '9') return false;
        }
        return true;
    }

    private static String basename(String path) {
        if (path == null) return "";
        int slash = path.lastIndexOf('/');
        return slash >= 0 ? path.substring(slash + 1) : path;
    }

    private static List<Integer> sortedList(Set<Integer> s) {
        List<Integer> list = new ArrayList<>(s);
        Collections.sort(list);
        return list;
    }
}
