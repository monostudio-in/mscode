package com.editor.monostudio.processes;

import android.content.ComponentCallbacks2;
import android.content.Context;
import android.content.res.Configuration;

import com.editor.monostudio.terminal.ProotCommandBuilder;
import com.editor.monostudio.terminal.RootfsManager;
import com.editor.monostudio.terminal.TerminalCommandBuilder;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Capacitor plugin exposing native Process & Resource Supervisor APIs to JS.
 */
@CapacitorPlugin(name = "ProcessSupervisor")
public class ProcessSupervisorPlugin extends Plugin {

    private final ProcessSupervisorManager manager = ProcessSupervisorManager.getInstance();
    private volatile AtomicBoolean activeStorageCancel;
    private volatile AtomicBoolean activeClearCacheCancel;
    private ComponentCallbacks2 trimCallbacks;

    private final ProcessSupervisorManager.SupervisorListener supervisorListener =
        new ProcessSupervisorManager.SupervisorListener() {
            @Override
            public void onStarted(ProcessRecord record) {
                notifyListeners("started", record.toJSObject());
            }

            @Override
            public void onExited(ProcessRecord record) {
                JSObject payload = new JSObject();
                payload.put("id", record.id);
                payload.put("pid", record.pid);
                payload.put("status", record.status);
                payload.put("code", record.exitCode != null ? record.exitCode : JSONObject.NULL);
                payload.put("signal", record.exitSignal != null ? record.exitSignal : JSONObject.NULL);
                if (record.exitHint != null) payload.put("hint", record.exitHint);
                notifyListeners("exited", payload);
            }

            @Override
            public void onLogChunk(String id, String chunk, long offset) {
                JSObject payload = new JSObject();
                payload.put("id", id);
                payload.put("chunk", chunk);
                payload.put("offset", offset);
                notifyListeners("logBatch", payload);
            }

            @Override
            public void onNotificationCountChanged(int importantProcessCount) {
                JSObject payload = new JSObject();
                payload.put("count", importantProcessCount);
                notifyListeners("notificationCount", payload);
            }
        };

    @Override
    public void load() {
        super.load();
        Context ctx = getContext();
        manager.initContext(ctx);
        manager.addListener(supervisorListener);

        trimCallbacks = new ComponentCallbacks2() {
            @Override
            public void onTrimMemory(int level) {
                JSObject payload = new JSObject();
                payload.put("level", level);
                notifyListeners("trimMemory", payload);
            }

            @Override
            public void onConfigurationChanged(Configuration newConfig) {}

            @Override
            public void onLowMemory() {
                JSObject payload = new JSObject();
                payload.put("level", ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL);
                notifyListeners("trimMemory", payload);
            }
        };
        if (ctx != null && ctx.getApplicationContext() != null) {
            ctx.getApplicationContext().registerComponentCallbacks(trimCallbacks);
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        manager.setAppForegrounded(true);
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        manager.setAppForegrounded(false);
    }

    @Override
    protected void handleOnDestroy() {
        manager.removeListener(supervisorListener);
        Context ctx = getContext();
        if (trimCallbacks != null && ctx != null && ctx.getApplicationContext() != null) {
            try {
                ctx.getApplicationContext().unregisterComponentCallbacks(trimCallbacks);
            } catch (Throwable ignored) {}
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void spawn(PluginCall call) {
        String id = call.getString("id", null);
        String name = call.getString("name", null);
        String category = call.getString("category", "OTHER");
        String environment = call.getString("environment", "native");
        String command = call.getString("command", "");
        String cwd = call.getString("cwd", "");
        String extensionId = call.getString("extensionId", null);
        String restartable = call.getString("restartable", "generic");
        Integer maxRamLimitMB = call.getInt("maxRamLimitMB", null);
        String limitAction = call.getString("limitAction", "warn");

        if (command == null || command.trim().isEmpty()) {
            call.reject("command is required");
            return;
        }

        List<String> args = new ArrayList<>();
        JSArray argsArr = call.getArray("args");
        if (argsArr != null) {
            for (int i = 0; i < argsArr.length(); i++) {
                try { args.add(argsArr.getString(i)); } catch (Exception ignored) {}
            }
        }

        List<Integer> declaredPorts = new ArrayList<>();
        JSArray portsArr = call.getArray("ports");
        if (portsArr != null) {
            for (int i = 0; i < portsArr.length(); i++) {
                try {
                    int p = portsArr.getInt(i);
                    if (p > 0 && p <= 65535) declaredPorts.add(p);
                } catch (Exception ignored) {}
            }
        }

        Map<String, String> customEnv = new HashMap<>();
        List<String> safeEnvKeys = new ArrayList<>();
        JSObject envObj = call.getObject("env");
        if (envObj != null) {
            Iterator<String> keys = envObj.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                String v = envObj.optString(k, "");
                customEnv.put(k, v);
                safeEnvKeys.add(k);
            }
        }

        new Thread(() -> {
            try {
                Context ctx = getContext();
                RootfsManager rootfs = new RootfsManager(ctx);
                String nativeLibDir = ctx.getApplicationInfo().nativeLibraryDir;

                StringBuilder shellCmd = new StringBuilder();
                if (!args.isEmpty()) {
                    shellCmd.append("exec ").append(shellQuote(command));
                    for (String a : args) {
                        shellCmd.append(' ').append(shellQuote(a));
                    }
                } else {
                    shellCmd.append(command);
                }

                boolean isAlpine = "alpine".equalsIgnoreCase(environment) || "proot".equalsIgnoreCase(environment);
                String[] fullExec;
                Map<String, String> envMap;
                String resolvedCwd;

                if (isAlpine) {
                    String arch = normalizeArch();
                    rootfs.ensureBinaries(arch);
                    rootfs.ensureRootfs(arch);
                    ProotCommandBuilder builder = new ProotCommandBuilder(rootfs, nativeLibDir);
                    fullExec = builder.buildBackgroundCommand(shellCmd.toString());
                    envMap = new HashMap<>(builder.getProotEnv());
                    envMap.putAll(customEnv);
                    resolvedCwd = (cwd != null && !cwd.isEmpty()) ? cwd : rootfs.getFilesDir();
                } else {
                    rootfs.ensureNativeBinaries();
                    TerminalCommandBuilder builder = new TerminalCommandBuilder(rootfs, nativeLibDir);
                    fullExec = builder.buildBackgroundCommand(shellCmd.toString());
                    envMap = new HashMap<>(builder.buildBackgroundEnvMap());
                    envMap.putAll(customEnv);
                    resolvedCwd = (cwd != null && !cwd.isEmpty() && !cwd.startsWith("content:"))
                        ? cwd
                        : rootfs.getHomePath();
                }

                String displayCmd = args.isEmpty()
                    ? command
                    : (command + " " + String.join(" ", args));
                String resolvedName = (name != null && !name.trim().isEmpty())
                    ? name.trim()
                    : basename(command);

                ProcessRecord rec = manager.spawnPipeProcess(
                    id,
                    resolvedName,
                    category,
                    isAlpine ? "alpine" : "native",
                    displayCmd,
                    fullExec,
                    args,
                    resolvedCwd,
                    envMap,
                    safeEnvKeys,
                    extensionId,
                    restartable,
                    declaredPorts,
                    maxRamLimitMB,
                    limitAction
                );
                call.resolve(rec.toJSObject());
            } catch (Exception e) {
                call.reject("spawn failed: " + e.getMessage(), e);
            }
        }, "proc-spawn").start();
    }

    @PluginMethod
    public void signal(PluginCall call) {
        String id = call.getString("id");
        String sig = call.getString("signal", "SIGTERM");
        if (id == null || id.isEmpty()) {
            call.reject("id is required");
            return;
        }
        try {
            manager.signalProcess(id, sig);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (SecurityException se) {
            call.reject("GUARD_REJECTED: " + se.getMessage(), se);
        } catch (Exception e) {
            call.reject("signal failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void markUnresponsive(PluginCall call) {
        String id = call.getString("id");
        if (id != null) manager.markUnresponsive(id);
        call.resolve();
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSArray arr = new JSArray();
        for (ProcessRecord rec : manager.getAllRecords()) {
            arr.put(rec.toJSObject());
        }
        JSObject ret = new JSObject();
        ret.put("processes", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void getLog(PluginCall call) {
        String id = call.getString("id");
        long sinceOffset = call.getLong("sinceOffset", 0L);
        if (id == null) {
            call.reject("id is required");
            return;
        }
        LogRingBuffer.LogSlice slice = manager.getLog(id, sinceOffset);
        JSObject ret = new JSObject();
        if (slice == null) {
            ret.put("chunk", "");
            ret.put("nextOffset", 0);
            ret.put("truncated", false);
        } else {
            ret.put("chunk", slice.chunk);
            ret.put("nextOffset", slice.nextOffset);
            ret.put("truncated", slice.truncated);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void writeStdin(PluginCall call) {
        String id = call.getString("id");
        String data = call.getString("data", "");
        if (id == null) {
            call.reject("id is required");
            return;
        }
        try {
            manager.writeStdin(id, data);
            call.resolve();
        } catch (Exception e) {
            call.reject("writeStdin failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void declarePort(PluginCall call) {
        String id = call.getString("id");
        Integer port = call.getInt("port");
        if (id != null && port != null) {
            manager.declarePort(id, port);
        }
        call.resolve();
    }

    @PluginMethod
    public void collect(PluginCall call) {
        List<String> ids = new ArrayList<>();
        Map<Integer, Long> explicitIdentities = new HashMap<>();

        JSArray items = call.getArray("identities");
        if (items != null) {
            for (int i = 0; i < items.length(); i++) {
                try {
                    JSONObject obj = items.getJSONObject(i);
                    String id = obj.optString("id", "");
                    int pid = obj.optInt("pid", -1);
                    long st = obj.optLong("startTime", -1L);
                    if (!id.isEmpty()) ids.add(id);
                    if (pid > 0 && st > 0) explicitIdentities.put(pid, st);
                } catch (Exception ignored) {}
            }
        }

        new Thread(() -> {
            JSArray samples = manager.collectMetrics(ids, explicitIdentities);
            JSObject ret = new JSObject();
            ret.put("samples", samples);
            call.resolve(ret);
        }, "proc-collect").start();
    }

    @PluginMethod
    public void getSystemSummary(PluginCall call) {
        double childrenMB = call.getDouble("childrenMB", 0.0);
        JSObject summary = manager.getCollector().getSystemSummary(getContext(), childrenMB);
        boolean notifEnabled = true;
        try {
            notifEnabled = androidx.core.app.NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
        } catch (Throwable ignored) {}
        summary.put("notificationsEnabled", notifEnabled);
        call.resolve(summary);
    }

    @PluginMethod
    public void getStorageSummary(PluginCall call) {
        if (activeStorageCancel != null) {
            activeStorageCancel.set(true);
        }
        final AtomicBoolean cancelFlag = new AtomicBoolean(false);
        activeStorageCancel = cancelFlag;

        new Thread(() -> {
            JSObject storage = manager.getCollector().computeStorageSummary(getContext(), cancelFlag);
            call.resolve(storage);
        }, "proc-storage").start();
    }

    @PluginMethod
    public void cancelStorageSummary(PluginCall call) {
        if (activeStorageCancel != null) {
            activeStorageCancel.set(true);
        }
        call.resolve();
    }

    @PluginMethod
    public void clearCache(PluginCall call) {
        List<String> folders = new ArrayList<>();
        JSArray arr = call.getArray("folders");
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                try { folders.add(arr.getString(i)); } catch (Exception ignored) {}
            }
        }

        if (activeClearCacheCancel != null) {
            activeClearCacheCancel.set(true);
        }
        final AtomicBoolean cancelFlag = new AtomicBoolean(false);
        activeClearCacheCancel = cancelFlag;

        Set<String> activeCwds = new HashSet<>();
        for (ProcessRecord rec : manager.getAllRecords()) {
            if (rec.isActive() && rec.cwd != null && !rec.cwd.isEmpty()) {
                activeCwds.add(rec.cwd);
            }
        }

        new Thread(() -> {
            JSObject res = manager.getCollector().clearCacheFolders(
                getContext(),
                folders,
                activeCwds,
                cancelFlag,
                (folder, freedMB, percent) -> {
                    JSObject prog = new JSObject();
                    prog.put("folder", folder);
                    prog.put("freedMB", freedMB);
                    prog.put("percent", percent);
                    notifyListeners("cacheProgress", prog);
                }
            );
            call.resolve(res);
        }, "proc-clear-cache").start();
    }

    @PluginMethod
    public void cancelClearCache(PluginCall call) {
        if (activeClearCacheCancel != null) {
            activeClearCacheCancel.set(true);
        }
        call.resolve();
    }

    @PluginMethod
    public void scanOrphans(PluginCall call) {
        new Thread(() -> {
            JSArray orphans = manager.scanOrphans(getContext());
            JSObject ret = new JSObject();
            ret.put("orphans", orphans);
            call.resolve(ret);
        }, "proc-orphans").start();
    }

    @PluginMethod
    public void killOrphans(PluginCall call) {
        List<Integer> pids = new ArrayList<>();
        JSArray arr = call.getArray("pids");
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                try {
                    int p = arr.getInt(i);
                    if (p > 1) pids.add(p);
                } catch (Exception ignored) {}
            }
        }
        new Thread(() -> {
            int killed = manager.killOrphans(pids);
            JSObject ret = new JSObject();
            ret.put("killed", killed);
            call.resolve(ret);
        }, "proc-kill-orphans").start();
    }

    @PluginMethod
    public void setConfig(PluginCall call) {
        Integer logBufferMB = call.getInt("logBufferMB", null);
        if (logBufferMB != null) {
            manager.setLogBufferMB(logBufferMB);
        }
        call.resolve();
    }

    private String normalizeArch() {
        String abi = android.os.Build.SUPPORTED_ABIS.length > 0
            ? android.os.Build.SUPPORTED_ABIS[0]
            : "arm64-v8a";
        if (abi.contains("arm64") || abi.contains("aarch64")) return "aarch64";
        if (abi.contains("x86_64")) return "x86_64";
        if (abi.contains("armeabi") || abi.contains("arm")) return "armhf";
        return "aarch64";
    }

    private static String shellQuote(String s) {
        return "'" + String.valueOf(s).replace("'", "'\\''") + "'";
    }

    private static String basename(String path) {
        if (path == null) return "process";
        int idx = path.lastIndexOf('/');
        String b = idx >= 0 ? path.substring(idx + 1) : path;
        return b.isEmpty() ? "process" : b;
    }
}
