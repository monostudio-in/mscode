package com.editor.monostudio.terminal.native_termux;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Opt-in per-package policy for proot `/data/data/com.termux/files/usr` prefix bind-mounting.
 *
 * Disabled by default for all packages to avoid `ptrace` syscall overhead.
 * Only packages explicitly opted in via this policy receive `-b "$PREFIX:/data/data/com.termux/files/usr"`
 * when executed through `_mscode_proot`.
 */
public final class ProotBindPolicy {

    private static final String PREFS_NAME = "mscode_proot_bind_policy_v1";
    private static final String KEY_OPT_IN_PACKAGES = "opt_in_packages";

    private final SharedPreferences prefs;

    public ProotBindPolicy(Context context) {
        this.prefs = context.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    /** Returns true ONLY if the given package/binary name explicitly opted into proot prefix bind. */
    public boolean isOptedIn(String packageOrBinaryName) {
        if (packageOrBinaryName == null || packageOrBinaryName.trim().isEmpty()) {
            return false;
        }
        String norm = normalizeName(packageOrBinaryName);
        Set<String> set = prefs.getStringSet(KEY_OPT_IN_PACKAGES, Collections.emptySet());
        return set != null && set.contains(norm);
    }

    public Set<String> getOptInPackages() {
        Set<String> set = prefs.getStringSet(KEY_OPT_IN_PACKAGES, Collections.emptySet());
        return set != null
                ? Collections.unmodifiableSet(new HashSet<>(set))
                : Collections.emptySet();
    }

    public void setOptIn(String packageOrBinaryName, boolean enabled) {
        if (packageOrBinaryName == null || packageOrBinaryName.trim().isEmpty()) return;
        String norm = normalizeName(packageOrBinaryName);
        Set<String> current = new HashSet<>(getOptInPackages());
        if (enabled) {
            current.add(norm);
        } else {
            current.remove(norm);
        }
        prefs.edit().putStringSet(KEY_OPT_IN_PACKAGES, current).apply();
    }

    /** Space-separated list exported as MSCODE_PROOT_BIND_PACKAGES for shell helpers. */
    public String toShellExportValue() {
        Set<String> set = getOptInPackages();
        if (set.isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        for (String pkg : set) {
            if (sb.length() > 0) sb.append(' ');
            sb.append(pkg);
        }
        return sb.toString();
    }

    private static String normalizeName(String raw) {
        String s = raw.trim().toLowerCase(Locale.ROOT);
        int slash = s.lastIndexOf('/');
        return slash >= 0 ? s.substring(slash + 1) : s;
    }
}
