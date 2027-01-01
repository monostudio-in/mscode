package com.editor.monostudio.processes;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArraySet;

/**
 * Immutable-identity + mutable-runtime state record for a supervised process.
 */
public final class ProcessRecord {

    public final String id;
    public String name;
    public final String category;      // LSP | DEV_SERVER | DAP | TERMINAL | BUILD_TASK | TOOL | OTHER
    public final String environment;   // native | alpine
    public final String command;
    public final List<String> args;
    public final String cwd;
    public final List<String> envKeys;
    public final String extensionId;
    public final String restartable;   // generic | owner | no
    public final Integer maxRamLimitMB;
    public final String limitAction;   // warn | stop

    public volatile int pid;
    public volatile int pgid;
    public volatile long startTime;

    public volatile String status;     // starting | running | stopping | unresponsive | exited | crashed | killed
    public volatile Integer exitCode;
    public volatile String exitSignal;
    public volatile Long exitedAt;
    public volatile String exitHint;
    public volatile boolean stopRequestedByUser = false;

    public final LogRingBuffer logBuffer;
    public final Set<Integer> declaredPorts = new CopyOnWriteArraySet<>();
    public final Set<Integer> detectedStdoutPorts = new CopyOnWriteArraySet<>();
    public volatile List<Integer> resolvedPorts = Collections.emptyList();
    public volatile String portsSource = "none";

    public volatile SupervisorNative.SpawnHandle spawnHandle;
    public volatile java.io.OutputStream externalStdin;

    public ProcessRecord(
            String id,
            String name,
            String category,
            String environment,
            String command,
            List<String> args,
            String cwd,
            List<String> envKeys,
            String extensionId,
            String restartable,
            Integer maxRamLimitMB,
            String limitAction,
            int logBufferMaxBytes) {
        this.id = id;
        this.name = name;
        this.category = category;
        this.environment = environment;
        this.command = command;
        this.args = args != null ? new ArrayList<>(args) : new ArrayList<>();
        this.cwd = cwd != null ? cwd : "";
        this.envKeys = envKeys != null ? new ArrayList<>(envKeys) : new ArrayList<>();
        this.extensionId = extensionId;
        this.restartable = restartable != null ? restartable : "generic";
        this.maxRamLimitMB = maxRamLimitMB;
        this.limitAction = limitAction != null ? limitAction : "warn";
        this.status = "starting";
        this.logBuffer = new LogRingBuffer(logBufferMaxBytes, LogRingBuffer.DEFAULT_MAX_LINES);
    }

    public boolean isActive() {
        return "starting".equals(status)
            || "running".equals(status)
            || "stopping".equals(status)
            || "unresponsive".equals(status);
    }

    public Set<Integer> getAllCandidatePorts() {
        Set<Integer> out = new LinkedHashSet<>(declaredPorts);
        out.addAll(detectedStdoutPorts);
        return out;
    }

    public JSObject toJSObject() {
        JSObject obj = new JSObject();
        obj.put("id", id);
        obj.put("pid", pid);
        obj.put("pgid", pgid);
        obj.put("startTime", startTime);
        obj.put("name", name);
        obj.put("category", category);
        obj.put("status", status);
        if (extensionId != null && !extensionId.isEmpty()) {
            obj.put("extensionId", extensionId);
        }
        obj.put("command", command);

        JSArray argsArr = new JSArray();
        for (String a : args) argsArr.put(a);
        obj.put("args", argsArr);

        obj.put("cwd", cwd);

        JSArray keysArr = new JSArray();
        for (String k : envKeys) keysArr.put(k);
        obj.put("envKeys", keysArr);

        obj.put("environment", environment);
        obj.put("restartable", restartable);
        obj.put("portsSource", portsSource);
        obj.put("logId", id);

        JSArray portsArr = new JSArray();
        for (Integer p : resolvedPorts) portsArr.put(p);
        obj.put("ports", portsArr);

        if (maxRamLimitMB != null && maxRamLimitMB > 0) {
            obj.put("maxRamLimitMB", maxRamLimitMB);
        }

        if (exitedAt != null) {
            JSObject exitObj = new JSObject();
            exitObj.put("code", exitCode != null ? exitCode : org.json.JSONObject.NULL);
            exitObj.put("signal", exitSignal != null ? exitSignal : org.json.JSONObject.NULL);
            exitObj.put("at", exitedAt);
            if (exitHint != null) exitObj.put("hint", exitHint);
            obj.put("exit", exitObj);
        }

        return obj;
    }
}
