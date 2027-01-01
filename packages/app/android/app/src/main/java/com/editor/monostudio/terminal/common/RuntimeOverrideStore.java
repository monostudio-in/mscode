package com.editor.monostudio.terminal.common;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Arrays;
import java.util.Collections;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Java-side persistence store for per-runtime Alpine fallback overrides.
 *
 * Key invariants:
 *  - Overrides are scoped strictly per runtime ID (`js-ts`, `python`, `sql`, `cpp`,
 *    `java-kotlin`, `android-build`), NEVER flipping the global terminal backend.
 *  - Every override is stamped with the running app's `versionCode` and `versionName`.
 *  - Whenever the app updates to a newer version, stale overrides are automatically
 *    invalidated on read so native execution is re-attempted cleanly.
 *  - Users can manually wipe all overrides via Settings -> Terminal -> "Reset fallbacks".
 */
public final class RuntimeOverrideStore {

    private static final String PREFS_NAME = "mscode_runtime_overrides_v1";
    private static final String KEY_OVERRIDES_JSON = "overrides_json";

    public static final List<String> KNOWN_RUNTIMES = Collections.unmodifiableList(Arrays.asList(
            "js-ts",
            "python",
            "sql",
            "cpp",
            "java-kotlin",
            "android-build"
    ));

    public static final class RuntimeOverride {
        public final String runtimeId;
        public final String backend;           // "native" or "proot"
        public final long appVersionCode;
        public final String appVersionName;
        public final String failureCode;       // e.g. LINKER_FAIL, CHILD_EXEC_FAIL
        public final String diagnosticSummary;
        public final long updatedAt;

        public RuntimeOverride(
                String runtimeId,
                String backend,
                long appVersionCode,
                String appVersionName,
                String failureCode,
                String diagnosticSummary,
                long updatedAt) {
            this.runtimeId = runtimeId;
            this.backend = backend;
            this.appVersionCode = appVersionCode;
            this.appVersionName = appVersionName != null ? appVersionName : "";
            this.failureCode = failureCode != null ? failureCode : "";
            this.diagnosticSummary = diagnosticSummary != null ? diagnosticSummary : "";
            this.updatedAt = updatedAt;
        }

        public JSONObject toJson() {
            JSONObject obj = new JSONObject();
            try {
                obj.put("runtimeId", runtimeId);
                obj.put("backend", backend);
                obj.put("appVersionCode", appVersionCode);
                obj.put("appVersionName", appVersionName);
                obj.put("failureCode", failureCode);
                obj.put("diagnosticSummary", diagnosticSummary);
                obj.put("updatedAt", updatedAt);
            } catch (JSONException ignored) {}
            return obj;
        }

        public static RuntimeOverride fromJson(String runtimeId, JSONObject obj) {
            if (obj == null) return null;
            String backend = obj.optString("backend", "native");
            long verCode = obj.optLong("appVersionCode", -1L);
            String verName = obj.optString("appVersionName", "");
            String failCode = obj.optString("failureCode", "");
            String diag = obj.optString("diagnosticSummary", "");
            long updatedAt = obj.optLong("updatedAt", 0L);
            return new RuntimeOverride(runtimeId, backend, verCode, verName, failCode, diag, updatedAt);
        }
    }

    private final SharedPreferences prefs;
    private final long currentVersionCode;
    private final String currentVersionName;

    public RuntimeOverrideStore(Context context) {
        Context appCtx = context.getApplicationContext();
        this.prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        long vCode = 1L;
        String vName = "0.0.0";
        try {
            PackageInfo pi = appCtx.getPackageManager().getPackageInfo(appCtx.getPackageName(), 0);
            if (pi != null) {
                vName = pi.versionName != null ? pi.versionName : "0.0.0";
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    vCode = pi.getLongVersionCode();
                } else {
                    //noinspection deprecation
                    vCode = pi.versionCode;
                }
            }
        } catch (Exception ignored) {
            // Fallback version defaults
        }
        this.currentVersionCode = vCode;
        this.currentVersionName = vName;
    }

    public long getCurrentVersionCode() {
        return currentVersionCode;
    }

    public String getCurrentVersionName() {
        return currentVersionName;
    }

    /**
     * Returns the active per-runtime override if one exists for the CURRENT app version.
     * Any override recorded by an older app version is automatically evicted so native
     * execution is retried after app updates.
     */
    public synchronized RuntimeOverride getOverride(String runtimeId) {
        if (runtimeId == null || runtimeId.trim().isEmpty()) return null;
        Map<String, RuntimeOverride> active = loadAndPruneStale();
        return active.get(normalizeRuntimeId(runtimeId));
    }

    /** Returns all active (non-expired) per-runtime overrides for the current app version. */
    public synchronized Map<String, RuntimeOverride> getAllActiveOverrides() {
        return Collections.unmodifiableMap(loadAndPruneStale());
    }

    /** Persist a user-confirmed per-runtime override stamped with the running app version. */
    public synchronized RuntimeOverride setOverride(
            String runtimeId,
            String backend,
            String failureCode,
            String diagnosticSummary) {
        String key = normalizeRuntimeId(runtimeId);
        String cleanBackend = "proot".equals(backend) ? "proot" : "native";
        Map<String, RuntimeOverride> active = loadAndPruneStale();
        RuntimeOverride entry = new RuntimeOverride(
                key,
                cleanBackend,
                currentVersionCode,
                currentVersionName,
                failureCode,
                diagnosticSummary,
                System.currentTimeMillis());
        active.put(key, entry);
        save(active);
        return entry;
    }

    /** Clear a single runtime's fallback override so it retries native immediately. */
    public synchronized boolean clearOverride(String runtimeId) {
        String key = normalizeRuntimeId(runtimeId);
        Map<String, RuntimeOverride> active = loadAndPruneStale();
        boolean removed = active.remove(key) != null;
        if (removed) {
            save(active);
        }
        return removed;
    }

    /** Clear all per-runtime overrides ("Reset fallbacks" setting). Returns count cleared. */
    public synchronized int resetAllOverrides() {
        Map<String, RuntimeOverride> active = loadAndPruneStale();
        int count = active.size();
        prefs.edit().remove(KEY_OVERRIDES_JSON).apply();
        return count;
    }

    private Map<String, RuntimeOverride> loadAndPruneStale() {
        Map<String, RuntimeOverride> result = new LinkedHashMap<>();
        String raw = prefs.getString(KEY_OVERRIDES_JSON, "");
        if (raw == null || raw.isEmpty()) return result;

        boolean pruned = false;
        try {
            JSONObject root = new JSONObject(raw);
            Iterator<String> keys = root.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                RuntimeOverride ov = RuntimeOverride.fromJson(k, root.optJSONObject(k));
                if (ov == null) {
                    pruned = true;
                    continue;
                }
                // Automatic expiration on app update (versionCode or versionName changed)
                boolean versionMatches = ov.appVersionCode == currentVersionCode
                        && currentVersionName.equals(ov.appVersionName);
                if (versionMatches) {
                    result.put(k, ov);
                } else {
                    pruned = true;
                }
            }
        } catch (JSONException e) {
            pruned = true;
        }

        if (pruned) {
            save(result);
        }
        return result;
    }

    private void save(Map<String, RuntimeOverride> overrides) {
        JSONObject root = new JSONObject();
        for (Map.Entry<String, RuntimeOverride> e : overrides.entrySet()) {
            try {
                root.put(e.getKey(), e.getValue().toJson());
            } catch (JSONException ignored) {}
        }
        prefs.edit().putString(KEY_OVERRIDES_JSON, root.toString()).apply();
    }

    /** Maps language IDs or tool names to canonical runtime override keys. */
    public static String normalizeRuntimeId(String raw) {
        if (raw == null) return "js-ts";
        String s = raw.trim().toLowerCase(java.util.Locale.ROOT);
        switch (s) {
            case "js":
            case "ts":
            case "javascript":
            case "typescript":
            case "javascriptreact":
            case "typescriptreact":
            case "node":
            case "nodejs":
            case "js-ts":
                return "js-ts";
            case "py":
            case "python":
            case "python3":
            case "pyright":
                return "python";
            case "sql":
            case "sqlite":
            case "sqlite3":
            case "postgres":
            case "mariadb":
                return "sql";
            case "c":
            case "cpp":
            case "c++":
            case "clang":
            case "clang++":
            case "clangd":
            case "cmake":
                return "cpp";
            case "java":
            case "kotlin":
            case "kotlinc":
            case "jdtls":
            case "java-kotlin":
                return "java-kotlin";
            case "android":
            case "android-build":
            case "aapt2":
            case "d8":
            case "gradle":
                return "android-build";
            default:
                return s;
        }
    }
}
