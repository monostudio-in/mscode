package com.editor.monostudio.terminal;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Builds the command array and environment for a terminal session
 * or a one-shot background execution.
 *
 * Pure native mode only:
 *   • libtoybox.so + Termux Bionic $PREFIX
 *   • No proot in interactive / normal background sessions
 *   • proot kept only as a helper for C/C++ (clang/gcc/tcc) via wrapWithProot()
 *
 * ─── targetSdk > 28 note ──────────────────────────────────────────────────
 *  Binary path always comes from nativeLibraryDir (libtoybox.so / libproot.so).
 *  Never point at a binary under getFilesDir() — Android blocks execution
 *  from writable app storage when targetSdkVersion is higher than 28.
 *  $PREFIX/bin is on PATH; non-executable binaries are run via system linker.
 */
public class TerminalCommandBuilder {

    private final String toyboxPath;
    private final String prootPath;
    private final String nativeLibDir;
    private final String filesDir;
    private final String homePath;
    private final String tmpPath;
    private final String prefixPath;
    private final String appDataDir;
    private final String legacyAppDataDir;

    public TerminalCommandBuilder(RootfsManager mgr, String nativeLibDir) {
        this.toyboxPath   = mgr.getToyboxPath();
        this.prootPath    = mgr.getProotPath();
        this.filesDir     = mgr.getFilesDir();
        this.nativeLibDir = nativeLibDir;
        this.homePath     = mgr.getHomePath();
        this.tmpPath      = mgr.getTmpPath();
        this.prefixPath   = mgr.getPrefixPath();
        File filesF = new File(this.filesDir);
        String parent = filesF.getParent();
        this.appDataDir = (parent != null && !parent.isEmpty()) ? parent : this.filesDir;
        String pkg = new File(this.appDataDir).getName();
        this.legacyAppDataDir = (pkg != null && !pkg.isEmpty() && !"/".equals(pkg))
                ? ("/data/data/" + pkg)
                : this.appDataDir;
    }

    // ─── Terminal session command ─────────────────────────────────────────────

    /**
     * Interactive PTY session command.
     *
     * Always starts {@code /system/bin/sh} so the process never fails with 127
     * when $PREFIX/bin/bash is missing, non-executable, or broken.
     *
     * Inside the shell:
     *   1. Try bash (direct or via linker) only if {@code --version} works
     *   2. Otherwise stay on mksh ({@code exec /system/bin/sh -i})
     *
     * bash + readline soft-wraps long lines (Termux). mksh only horizontal-scrolls.
     * Init script: bash uses --rcfile; mksh uses ENV= (see {@link #buildSessionEnv}).
     */
    public String[] buildSessionCommand(String initScriptPath) {
        List<String> cmd = new ArrayList<>();
        cmd.add("/system/bin/sh");
        cmd.add("-c");

        String safePrefix = prefixPath.replace("'", "'\\''");
        String safeRc = (initScriptPath != null && !initScriptPath.isEmpty())
            ? initScriptPath.replace("'", "'\\''")
            : (homePath + "/.bashrc").replace("'", "'\\''");

        // Probe bash before exec — broken/partial installs must not kill the session (exit 127).
        StringBuilder w = new StringBuilder(512);
        w.append("PREFIX='").append(safePrefix).append("'; ");
        w.append("RC='").append(safeRc).append("'; ");
        w.append("export ENV=\"$RC\"; ");
        w.append("BASH_BIN=\"$PREFIX/bin/bash\"; ");
        w.append("L=/system/bin/linker64; [ -x \"$L\" ] || L=/system/bin/linker; ");
        w.append("run_bash() { ");
        w.append("  if [ -x \"$BASH_BIN\" ] && \"$BASH_BIN\" --version >/dev/null 2>&1; then ");
        w.append("    exec \"$BASH_BIN\" --rcfile \"$RC\" -i; ");
        w.append("  fi; ");
        w.append("  if [ -f \"$BASH_BIN\" ] && [ -x \"$L\" ] && \"$L\" \"$BASH_BIN\" --version >/dev/null 2>&1; then ");
        w.append("    exec \"$L\" \"$BASH_BIN\" --rcfile \"$RC\" -i; ");
        w.append("  fi; ");
        w.append("  return 1; ");
        w.append("}; ");
        w.append("run_bash || exec /system/bin/sh -i");

        cmd.add(w.toString());
        return cmd.toArray(new String[0]);
    }

    /** True when $PREFIX/bin/bash exists (may still fall back to mksh if it fails to run). */
    public boolean usesBash() {
        return new File(prefixPath, "bin/bash").isFile();
    }

    /**
     * Full command for backgroundExecute() — no PTY, no init script.
     * Always pure native.
     *
     * @param shellCommand  The sh -c command to run.
     */
    public String[] buildBackgroundCommand(String shellCommand) {
        List<String> cmd = new ArrayList<>();
        cmd.add("/system/bin/sh");
        cmd.add("-c");

        String envFile = filesDir + "/mscode_env.sh";
        String safePrefix = prefixPath.replace("'", "'\\''");
        String safeTmp = tmpPath.replace("'", "'\\''");
        String safeHome = homePath.replace("'", "'\\''");
        String safeLib = nativeLibDir.replace("'", "'\\''");
        String safeEnv = envFile.replace("'", "'\\''");
        String safeToybox = toyboxPath.replace("'", "'\\''");

        StringBuilder w = new StringBuilder();
        w.append("MSCODE_BANNER_SHOWN=1; ");
        w.append("export HOME='").append(safeHome).append("'; ");
        w.append("export TMPDIR='").append(safeTmp).append("'; ");
        w.append("export PREFIX='").append(safePrefix).append("'; ");
        w.append("export TERMUX_PREFIX='").append(safePrefix).append("'; ");
        w.append("export TERMUX__PREFIX='").append(safePrefix).append("'; ");
        w.append("export TERMUX__ROOTFS='").append(filesDir.replace("'", "'\\''")).append("'; ");
        w.append("export TERMUX_APP__DATA_DIR='").append(appDataDir.replace("'", "'\\''")).append("'; ");
        w.append("export TERMUX_APP__LEGACY_DATA_DIR='").append(legacyAppDataDir.replace("'", "'\\''")).append("'; ");
        w.append("export TERMUX_EXEC__SYSTEM_LINKER_EXEC__MODE=enable; ");
        w.append("export TOYBOX='").append(safeToybox).append("'; ");
        w.append("export ANDROID_HOME=\"${ANDROID_HOME:-").append(safePrefix).append("/share/android-sdk}\"; ");
        w.append("export ANDROID_SDK_ROOT=\"${ANDROID_SDK_ROOT:-$ANDROID_HOME}\"; ");
        w.append("export GRADLE_USER_HOME=\"${GRADLE_USER_HOME:-").append(safeHome).append("/.gradle}\"; ");
        w.append("[ -f '").append(safePrefix).append("/bin/aapt2' ] && export MSCODE_AAPT2='").append(safePrefix).append("/bin/aapt2'; ");
        w.append("[ -d '").append(safePrefix).append("/opt/kotlin' ] && export KOTLIN_HOME='").append(safePrefix).append("/opt/kotlin'; ");
        w.append("export PATH=\"/system/bin:/system/xbin:")
         .append(safeLib).append(":")
         .append(safePrefix).append("/bin:")
         .append(safePrefix).append("/bin/applets:")
         .append(safePrefix).append("/share/android-sdk/cmdline-tools/latest/bin:")
         .append(safePrefix).append("/share/android-sdk/platform-tools\"; ");
        w.append("export LD_LIBRARY_PATH=\"")
         .append(safePrefix).append("/lib:")
         .append(safeLib).append("\"; ");
        w.append("export ANDROID_DATA=/data ANDROID_ROOT=/system ANDROID_STORAGE=/storage; ");
        w.append("export SSL_CERT_FILE='").append(safePrefix).append("/etc/tls/cert.pem'; ");
        w.append("export CURL_CA_BUNDLE=\"$SSL_CERT_FILE\"; ");
        w.append("export REQUESTS_CA_BUNDLE=\"$SSL_CERT_FILE\"; ");
        w.append("export PIP_CERT=\"$SSL_CERT_FILE\"; ");
        w.append("export GIT_SSL_CAINFO=\"$SSL_CERT_FILE\"; ");
        w.append("export GIT_EXEC_PATH='").append(safePrefix).append("/libexec/git-core'; ");
        w.append("export GIT_TEMPLATE_DIR='").append(safePrefix).append("/share/git-core/templates'; ");
        w.append("export SHELL=/system/bin/sh; ");
        w.append("export npm_config_script_shell=/system/bin/sh; ");
        w.append("export npm_config_prefix='").append(safePrefix).append("'; ");
        w.append("if [ -f '").append(safePrefix).append("/etc/mscode_node_preload.cjs' ]; then ");
        w.append("case \"${NODE_OPTIONS:-}\" in *mscode_node_preload.cjs*) ;; ");
        w.append("*) export NODE_OPTIONS=\"${NODE_OPTIONS:+$NODE_OPTIONS }--require ").append(safePrefix).append("/etc/mscode_node_preload.cjs\" ;; esac; fi; ");
        w.append("MSCODE_LINKER=/system/bin/linker64; ");
        w.append("[ -x /system/bin/linker64 ] || MSCODE_LINKER=/system/bin/linker; ");
        w.append("export MSCODE_LINKER; ");
        // Source shared env so elf()/bb()/pkg/PREFIX tool wrappers exist
        w.append("[ -f '").append(safeEnv).append("' ] && . '").append(safeEnv).append("'; ");
        // Re-assert W^X-safe PATH: /system/bin ahead of $PREFIX/bin so non-wrapped coreutils
        // (grep/head/find/cat/ls) never hit EACCES on targetSdk>28; PREFIX tools win via shell wrappers.
        w.append("export PATH=\"/system/bin:/system/xbin:")
         .append(safeLib).append(":")
         .append(safePrefix).append("/bin:")
         .append(safePrefix).append("/bin/applets:")
         .append(safePrefix).append("/share/android-sdk/cmdline-tools/latest/bin:")
         .append(safePrefix).append("/share/android-sdk/platform-tools\"; ");
        // Clear any leftover busybox functions for coreutils that exist in /system/bin
        w.append("for _c in ls cat cp mv rm mkdir rmdir grep find head tail wc uname ");
        w.append("chmod chown sed sort cut tr uniq basename dirname pwd echo printf sleep date touch ");
        w.append("ln readlink stat du df ps kill id which xargs tee md5sum base64 gzip diff ");
        w.append("yes true false test env printenv seq expr realpath mktemp clear; do ");
        w.append("if [ -x \"/system/bin/$_c\" ]; then unset -f $_c 2>/dev/null; fi; done; ");
        w.append("unalias -a 2>/dev/null; ");
        // Fallback bb()/elf() in case mscode_env.sh has not been generated yet on first boot
        w.append("type bb >/dev/null 2>&1 || bb() { _a=\"$1\"; shift; ( exec -a \"$_a\" \"$TOYBOX\" \"$@\" ); }; ");
        w.append("type elf >/dev/null 2>&1 || elf() { _b=\"$1\"; shift; ");
        w.append("if [ -n \"$MSCODE_LINKER\" ]; then \"$MSCODE_LINKER\" \"$_b\" \"$@\"; else \"$_b\" \"$@\"; fi; }; ");
        // runpfx always routes through elf() / $MSCODE_LINKER on targetSdk>28
        w.append("runpfx() {");
        w.append(" _n=\"$1\"; shift; _b=\"$PREFIX/bin/$_n\";");
        w.append(" if type \"$_n\" >/dev/null 2>&1; then \"$_n\" \"$@\"; return $?; fi;");
        w.append(" if [ -f \"$_b\" ]; then");
        w.append("  elf \"$_b\" \"$@\";");
        w.append("  return $?; fi; return 127; }; ");
        w.append(shellCommand);
        cmd.add(w.toString());
        return cmd.toArray(new String[0]);
    }

    // ─── Environment ─────────────────────────────────────────────────────────

    /**
     * Environment for PTY sessions (full set).
     */
    public String[] buildSessionEnv() {
        return buildSessionEnv(null);
    }

    /**
     * @param initScriptPath  if non-null, set ENV= so interactive sh sources it
     */
    public String[] buildSessionEnv(String initScriptPath) {
        List<String> env = new ArrayList<>();
        env.add("HOME=" + homePath);
        env.add("TMPDIR=" + tmpPath);
        env.add("PREFIX=" + prefixPath);
        env.add("TERM=xterm-256color");
        env.add("LANG=C.UTF-8");
        // /system/bin first so direct execve of coreutils (grep/head/ls) never hits W^X EACCES
        // on targetSdk>28; Termux tools in $PREFIX/bin are launched via elf() shell wrappers.
        String androidSdkPath = prefixPath + "/share/android-sdk";
        env.add("ANDROID_HOME=" + androidSdkPath);
        env.add("ANDROID_SDK_ROOT=" + androidSdkPath);
        env.add("GRADLE_USER_HOME=" + homePath + "/.gradle");
        File aapt2Bin = new File(prefixPath, "bin/aapt2");
        if (aapt2Bin.isFile()) {
            env.add("MSCODE_AAPT2=" + aapt2Bin.getAbsolutePath());
        }
        File kotlinHome = new File(prefixPath, "opt/kotlin");
        if (kotlinHome.isDirectory()) {
            env.add("KOTLIN_HOME=" + kotlinHome.getAbsolutePath());
        }
        env.add("PATH=/system/bin:/system/xbin:" + nativeLibDir + ":"
                + prefixPath + "/bin:" + prefixPath + "/bin/applets:"
                + androidSdkPath + "/cmdline-tools/latest/bin:"
                + androidSdkPath + "/platform-tools");
        String jvmHome = detectJvmHome();
        env.add("LD_LIBRARY_PATH=" + buildLdLibraryPath(jvmHome));
        if (jvmHome != null) {
            env.add("JAVA_HOME=" + jvmHome);
        }
        env.add("TOYBOX=" + toyboxPath);
        // Termux & libtermux-exec 2.5 compatibility aliases (CRITICAL: without
        // TERMUX_APP__DATA_DIR / TERMUX__PREFIX, libtermux-exec checks /data/data/com.termux
        // and skips linker64 trampolining for binaries under this app's data dir).
        env.add("TERMUX_PREFIX=" + prefixPath);
        env.add("TERMUX__PREFIX=" + prefixPath);
        env.add("TERMUX__ROOTFS=" + filesDir);
        env.add("TERMUX_APP__DATA_DIR=" + appDataDir);
        env.add("TERMUX_APP__LEGACY_DATA_DIR=" + legacyAppDataDir);
        env.add("TERMUX_EXEC__SYSTEM_LINKER_EXEC__MODE=enable");
        env.add("TERMUX_VERSION=mscode");
        File rustSrcDir = new File(prefixPath, "lib/rustlib/src/rust/library");
        if (rustSrcDir.isDirectory()) {
            env.add("RUST_SRC_PATH=" + rustSrcDir.getAbsolutePath());
        }
        env.add("ANDROID_DATA=/data");
        env.add("ANDROID_ROOT=/system");
        env.add("ANDROID_STORAGE=/storage");
        env.add("TERMINFO=" + prefixPath + "/share/terminfo");
        env.add("SSL_CERT_FILE=" + prefixPath + "/etc/tls/cert.pem");
        env.add("CURL_CA_BUNDLE=" + prefixPath + "/etc/tls/cert.pem");
        env.add("REQUESTS_CA_BUNDLE=" + prefixPath + "/etc/tls/cert.pem");
        env.add("PIP_CERT=" + prefixPath + "/etc/tls/cert.pem");
        env.add("GIT_SSL_CAINFO=" + prefixPath + "/etc/tls/cert.pem");
        env.add("GIT_EXEC_PATH=" + prefixPath + "/libexec/git-core");
        env.add("GIT_TEMPLATE_DIR=" + prefixPath + "/share/git-core/templates");
        env.add("SHELL=/system/bin/sh");
        env.add("npm_config_script_shell=/system/bin/sh");
        env.add("npm_config_prefix=" + prefixPath);
        File nodePreload = new File(prefixPath, "etc/mscode_node_preload.cjs");
        if (nodePreload.isFile()) {
            env.add("NODE_OPTIONS=--require " + nodePreload.getAbsolutePath());
        }
        // proot binary lives in nativeLibraryDir — used for C/C++ and multi-process tools (git)
        env.add("MSCODE_PROOT=" + prootPath);
        env.add("PROOT_LOADER=" + nativeLibDir + "/libproot-loader.so");
        File l32e = new File(nativeLibDir, "libproot-loader32.so");
        if (l32e.exists()) {
            env.add("PROOT_LOADER32=" + l32e.getAbsolutePath());
        }
        env.add("PROOT_TMP_DIR=" + tmpPath);
        if (initScriptPath != null && !initScriptPath.isEmpty()) {
            // mksh sources $ENV for interactive shells; bash uses --rcfile instead
            env.add("ENV=" + initScriptPath);
        }
        // readline: soft-wrap long lines & bracketed paste (Termux behaviour). Used when bash is the shell.
        File inputrc = new File(prefixPath, "etc/inputrc");
        if (!inputrc.isFile()) {
            com.editor.monostudio.terminal.initenv.BashEnvWriter.writeInputrc(inputrc.getParentFile());
        }
        env.add("INPUTRC=" + inputrc.getAbsolutePath());
        // Hook execve() in interactive shells via libtermux-exec.so so ELF binaries
        // in $PREFIX/bin or external storage run seamlessly through linker64.
        File termuxExec = new File(nativeLibDir, "libtermux-exec.so");
        if (termuxExec.isFile()) {
            env.add("LD_PRELOAD=" + termuxExec.getAbsolutePath());
        }
        return env.toArray(new String[0]);
    }

    /**
     * Environment map for ProcessBuilder-based background execution.
     * Call pb.environment().clear() first, then putAll(this).
     */
    public Map<String, String> buildBackgroundEnvMap() {
        Map<String, String> map = new java.util.LinkedHashMap<>();
        map.put("HOME",            homePath);
        map.put("TMPDIR",          tmpPath);
        map.put("PREFIX",          prefixPath);
        map.put("TERM",            "xterm-256color");
        map.put("LANG",            "C.UTF-8");
        String bgAndroidSdk = prefixPath + "/share/android-sdk";
        map.put("ANDROID_HOME",     bgAndroidSdk);
        map.put("ANDROID_SDK_ROOT", bgAndroidSdk);
        map.put("GRADLE_USER_HOME", homePath + "/.gradle");
        File bgAapt2 = new File(prefixPath, "bin/aapt2");
        if (bgAapt2.isFile()) {
            map.put("MSCODE_AAPT2", bgAapt2.getAbsolutePath());
        }
        File bgKotlinHome = new File(prefixPath, "opt/kotlin");
        if (bgKotlinHome.isDirectory()) {
            map.put("KOTLIN_HOME", bgKotlinHome.getAbsolutePath());
        }
        map.put("PATH", "/system/bin:/system/xbin:" + nativeLibDir + ":"
                + prefixPath + "/bin:" + prefixPath + "/bin/applets:"
                + bgAndroidSdk + "/cmdline-tools/latest/bin:"
                + bgAndroidSdk + "/platform-tools");
        String jvmHome = detectJvmHome();
        map.put("LD_LIBRARY_PATH", buildLdLibraryPath(jvmHome));
        if (jvmHome != null) {
            map.put("JAVA_HOME", jvmHome);
        }
        map.put("TOYBOX",          toyboxPath);
        map.put("TERMUX_PREFIX",   prefixPath);
        map.put("TERMUX__PREFIX",  prefixPath);
        map.put("TERMUX__ROOTFS",  filesDir);
        map.put("TERMUX_APP__DATA_DIR", appDataDir);
        map.put("TERMUX_APP__LEGACY_DATA_DIR", legacyAppDataDir);
        map.put("TERMUX_EXEC__SYSTEM_LINKER_EXEC__MODE", "enable");
        map.put("TERMUX_VERSION",  "mscode");
        File bgRustSrcDir = new File(prefixPath, "lib/rustlib/src/rust/library");
        if (bgRustSrcDir.isDirectory()) {
            map.put("RUST_SRC_PATH", bgRustSrcDir.getAbsolutePath());
        }
        map.put("ANDROID_DATA",    "/data");
        map.put("ANDROID_ROOT",    "/system");
        map.put("ANDROID_STORAGE", "/storage");
        map.put("TERMINFO",        prefixPath + "/share/terminfo");
        map.put("SSL_CERT_FILE",      prefixPath + "/etc/tls/cert.pem");
        map.put("CURL_CA_BUNDLE",     prefixPath + "/etc/tls/cert.pem");
        map.put("REQUESTS_CA_BUNDLE", prefixPath + "/etc/tls/cert.pem");
        map.put("PIP_CERT",           prefixPath + "/etc/tls/cert.pem");
        map.put("GIT_SSL_CAINFO",     prefixPath + "/etc/tls/cert.pem");
        map.put("GIT_EXEC_PATH",   prefixPath + "/libexec/git-core");
        map.put("GIT_TEMPLATE_DIR", prefixPath + "/share/git-core/templates");
        map.put("SHELL",           "/system/bin/sh");
        map.put("npm_config_script_shell", "/system/bin/sh");
        map.put("npm_config_prefix", prefixPath);
        File bgNodePreload = new File(prefixPath, "etc/mscode_node_preload.cjs");
        if (bgNodePreload.isFile()) {
            map.put("NODE_OPTIONS", "--require " + bgNodePreload.getAbsolutePath());
        }
        // proot helper (clang / git child execve)
        map.put("MSCODE_PROOT",    prootPath);
        map.put("PROOT_LOADER",    nativeLibDir + "/libproot-loader.so");
        File l32 = new File(nativeLibDir, "libproot-loader32.so");
        if (l32.exists()) {
            map.put("PROOT_LOADER32", l32.getAbsolutePath());
        }
        map.put("PROOT_TMP_DIR",   tmpPath);

        // ── LD_PRELOAD: node-exec fix (targetSdk>28) ────────────────────────
        // $PREFIX/bin/node lives under app-private writable storage, so a
        // direct execve() of it is denied by the OS ("Permission denied")
        // regardless of file permission bits. libtermux-exec.so hooks
        // execve()/posix_spawn() inside the CALLING process to route around
        // this (memfd + fexecve trick), exactly like real Termux.
        //
        // CRITICAL: this must be set here, in the env map handed to
        // ProcessBuilder BEFORE `sh` is spawned — the dynamic linker only
        // reads LD_PRELOAD when a process image is loaded. Exporting it
        // later, inside a running shell script, is too late: that shell's
        // own libc symbols are already resolved and won't be hooked.
        File termuxExec = new File(nativeLibDir, "libtermux-exec.so");
        if (termuxExec.isFile()) {
            map.put("LD_PRELOAD", termuxExec.getAbsolutePath());
        }

        return map;
    }

    // ─── C/C++ helper only (proot) ────────────────────────────────────────────

    /**
     * Build a shell snippet that runs {@code guestCmd} under proot with host root (-r /).
     * proot intercepts execve → can load ELF from non-executable $PREFIX (targetSdk>28).
     * Used for clang/tcc/gcc only — interactive shell stays pure native.
     */
    public String wrapWithProot(String guestCmd) {
        return wrapWithProot(guestCmd, false);
    }

    /**
     * Build a shell snippet that runs {@code guestCmd} under proot with host root (-r /).
     * Prefix bind-mount (`/data/data/com.termux/files/usr`) is strictly opt-in per package
     * via {@code bindPrefix} to avoid unnecessary ptrace overhead by default.
     */
    public String wrapWithProot(String guestCmd, boolean bindPrefix) {
        String termuxTmp = "/data/data/com.termux/files/usr/tmp";
        String prefixBind = bindPrefix
            ? (" -b " + prefixPath + ":/data/data/com.termux/files/usr")
            : "";
        return "( unset LD_PRELOAD; export PROOT_IGNORE_MISSING_BINDINGS=1; \"" + prootPath + "\""
            + " --link2symlink --kill-on-exit -L -0 -r /"
            + " -b /system -b /data -b /dev -b /proc -b /sys"
            + " -b /storage -b /sdcard -b /apex"
            + prefixBind
            + " -b " + tmpPath + ":" + termuxTmp
            + " -b " + tmpPath + ":/tmp"
            + " -w \"$PWD\""
            + " /system/bin/sh -c " + shellQuote(guestCmd) + " )";
    }

    private String detectJvmHome() {
        String relBin = com.editor.monostudio.terminal.native_termux.PrefixShebangNormalizer
                .findOpenJdkBinRelPath(new File(prefixPath));
        if (relBin == null) return null;
        File binDir = new File(prefixPath, relBin);
        File home = binDir.getParentFile();
        return home != null && home.isDirectory() ? home.getAbsolutePath() : null;
    }

    private String buildLdLibraryPath(String jvmHome) {
        StringBuilder sb = new StringBuilder();
        if (jvmHome != null) {
            File lib = new File(jvmHome, "lib");
            File srv = new File(jvmHome, "lib/server");
            File jli = new File(jvmHome, "lib/jli");
            if (jli.isDirectory()) sb.append(jli.getAbsolutePath()).append(':');
            if (srv.isDirectory()) sb.append(srv.getAbsolutePath()).append(':');
            if (lib.isDirectory()) sb.append(lib.getAbsolutePath()).append(':');
        }
        sb.append(prefixPath).append("/lib:").append(nativeLibDir);
        return sb.toString();
    }

    private static String shellQuote(String s) {
        return "'" + s.replace("'", "'\\''") + "'";
    }

    // ─── Accessors ────────────────────────────────────────────────────────────

    public String getToyboxPath() { return toyboxPath; }
    public String getProotPath()  { return prootPath; }
    public String getPrefixPath() { return prefixPath; }
}