package com.editor.monostudio.terminal.initenv;

import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * Writes $PREFIX/etc/mscode_bash_env.sh once from Java.
 * Bash scripts (BASH_ENV) do not inherit mksh functions from mscode_env.sh.
 */
public final class BashEnvWriter {
    private static final String TAG = "BashEnvWriter";

    private BashEnvWriter() {}

    public static void write(String prefix, String safePrefix, String safeToybox,
                             String safeLib, File[] bins) {
        StringBuilder b = new StringBuilder(4096);
        b.append("# Auto-generated for bash scripts (neofetch, etc.) — do not hand-edit\n");
        b.append("export PREFIX='").append(safePrefix).append("'\n");
        b.append("export TERMUX_PREFIX='").append(safePrefix).append("'\n");
        b.append("export TOYBOX='").append(safeToybox).append("'\n");
        b.append("export LD_LIBRARY_PATH='").append(safePrefix).append("/lib:")
         .append(safePrefix).append("/lib/glibc:").append(safeLib).append("'\n");
        b.append("export PATH='").append(safePrefix).append("/bin:")
         .append(safePrefix).append("/bin/applets:").append(safeLib)
         .append(":/system/bin:/system/xbin'\n");
        b.append("export TERMINFO='").append(safePrefix).append("/share/terminfo'\n");
        b.append("if [ -f '").append(safePrefix).append("/etc/tls/cert.pem' ]; then\n");
        b.append("  export CURL_CA_BUNDLE='").append(safePrefix).append("/etc/tls/cert.pem'\n");
        b.append("  export SSL_CERT_FILE=\"$CURL_CA_BUNDLE\"\n");
        b.append("  export REQUESTS_CA_BUNDLE=\"$CURL_CA_BUNDLE\"\n");
        b.append("  export PIP_CERT=\"$CURL_CA_BUNDLE\"\n");
        b.append("  export GIT_SSL_CAINFO=\"$CURL_CA_BUNDLE\"\n");
        b.append("fi\n");
        b.append("export GIT_EXEC_PATH='").append(safePrefix).append("/libexec/git-core'\n");
        b.append("export GIT_TEMPLATE_DIR='").append(safePrefix).append("/share/git-core/templates'\n");
        b.append("export ANDROID_DATA=/data\n");
        b.append("export ANDROID_ROOT=/system\n");
        b.append("bb() { [ $# -lt 1 ] && return 1; local a=\"$1\"; shift; ( exec -a \"$a\" \"$TOYBOX\" \"$@\" ); }\n");
        b.append("_mscode_proot() { ( unset LD_PRELOAD; export PROOT_IGNORE_MISSING_BINDINGS=1; export GIT_EXEC_PATH=\"${GIT_EXEC_PATH:-$PREFIX/libexec/git-core}\"; export GIT_TEMPLATE_DIR=\"${GIT_TEMPLATE_DIR:-$PREFIX/share/git-core/templates}\"; [ -n \"$SSL_CERT_FILE\" ] && export SSL_CERT_FILE GIT_SSL_CAINFO=\"${GIT_SSL_CAINFO:-$SSL_CERT_FILE}\"; \"$MSCODE_PROOT\" --link2symlink --kill-on-exit -L -0 -r / -b /system -b /data -b /dev -b /proc -b /sys -b /storage -b /sdcard -b /apex -b \"$PREFIX\" -b \"${TMPDIR:-$PREFIX/tmp}:/data/data/com.termux/files/usr/tmp\" -b \"${TMPDIR:-$PREFIX/tmp}:/tmp\" -w \"$PWD\" \"$@\" ); }\n");
        b.append("clang() { [ -f \"$PREFIX/bin/clang\" ] || return 127; _mscode_proot \"$PREFIX/bin/clang\" \"$@\"; }\n");
        b.append("_mscode_clangxx() { _mscode_proot \"$PREFIX/bin/clang++\" \"$@\"; }\n");
        b.append("alias 'clang++'=_mscode_clangxx\n");
        b.append("gcc() { if [ -f \"$PREFIX/bin/gcc\" ]; then _mscode_proot \"$PREFIX/bin/gcc\" \"$@\"; elif [ -f \"$PREFIX/bin/clang\" ]; then _mscode_proot \"$PREFIX/bin/clang\" \"$@\"; else return 127; fi; }\n");
        b.append("_mscode_gxx() { if [ -f \"$PREFIX/bin/g++\" ]; then _mscode_proot \"$PREFIX/bin/g++\" \"$@\"; elif [ -f \"$PREFIX/bin/clang++\" ]; then _mscode_proot \"$PREFIX/bin/clang++\" \"$@\"; else return 127; fi; }\n");
        b.append("alias 'g++'=_mscode_gxx\n");
        b.append("cc() { gcc \"$@\"; }\n");
        b.append("_mscode_cxx() { _mscode_gxx \"$@\"; }\n");
        b.append("alias 'c++'=_mscode_cxx\n");
        b.append("elf() { local _b=\"$1\"; shift; [ -f \"$_b\" ] || return 127; if [ -n \"$MSCODE_LINKER\" ]; then \"$MSCODE_LINKER\" \"$_b\" \"$@\"; else \"$_b\" \"$@\"; fi; }\n");
        b.append("run() { [ $# -lt 1 ] && return 1; local _rb=\"$1\"; shift; case \"$_rb\" in /*) ;; ./*) _rb=\"$PWD/${_rb#./}\" ;; *) _rb=\"$PWD/$_rb\" ;; esac; [ -f \"$_rb\" ] || return 127; local _td=\"${TMPDIR:-$PREFIX/tmp}\"; mkdir -p \"$_td\"; local _rc=\"$_td/mscode_run_$$\"; cp \"$_rb\" \"$_rc\" || return 1; chmod 755 \"$_rc\" 2>/dev/null; local _st=0; if [ -n \"$MSCODE_LINKER\" ] && (grep -q '/system/bin/linker' \"$_rc\" 2>/dev/null || [ -z \"$MSCODE_PROOT\" ]); then \"$MSCODE_LINKER\" \"$_rc\" \"$@\"; _st=$?; elif [ -n \"$MSCODE_PROOT\" ] && [ -f \"$MSCODE_PROOT\" ]; then _mscode_proot \"$_rc\" \"$@\"; _st=$?; else \"$_rc\" \"$@\"; _st=$?; fi; rm -f \"$_rc\"; return $_st; }\n");
        b.append("git() { [ -f \"$PREFIX/bin/git\" ] || return 127; if [ -n \"$MSCODE_PROOT\" ] && [ -f \"$MSCODE_PROOT\" ]; then _mscode_proot \"$PREFIX/bin/git\" \"$@\"; else elf \"$PREFIX/bin/git\" \"$@\"; fi; }\n");
        b.append("_mscode_is_shared_storage() { case \"${1:-$PWD}\" in /storage/*|/sdcard|/sdcard/*|/mnt/user/*|/mnt/runtime/*|/mnt/media_rw/*) return 0 ;; *) return 1 ;; esac; }\n");
        b.append("_mscode_npm_needs_shims() { case \"${1:-}\" in install|i|add|ci|uninstall|un|rm|remove|init|config|cache|login|logout|whoami|view|info|search|ls|list|outdated|audit|doctor|version|-v|--version|help|-h|--help|pkg|prune|dedupe|update|up) return 1 ;; *) return 0 ;; esac; }\n");
        b.append("_mscode_npm_bin_dir() { [ -f \"$PREFIX/etc/mscode_npm_bins.js\" ] && [ -f \"$PREFIX/bin/node\" ] && elf \"$PREFIX/bin/node\" \"$PREFIX/etc/mscode_npm_bins.js\" 2>/dev/null || true; }\n");
        b.append("npm() { local _s=0 _e=0 _a _sub=\"\" _shim=\"\"; _mscode_is_shared_storage \"$PWD\" && _s=1; for _a in \"$@\"; do if [ -z \"$_sub\" ]; then case \"$_a\" in -*) ;; *) _sub=\"$_a\" ;; esac; fi; case \"$_a\" in --bin-links|--bin-links=*|--no-bin-links) _e=1 ;; /storage/*|/sdcard|/sdcard/*|/mnt/user/*|/mnt/runtime/*|/mnt/media_rw/*|--prefix=/storage/*|--prefix=/sdcard*|-C/storage/*|-C/sdcard*) _s=1 ;; esac; done; local _nb=0; [ \"$_s\" = 1 ] && [ \"$_e\" = 0 ] && [ -z \"${npm_config_bin_links+x}\" ] && _nb=1; [ \"$_s\" = 1 ] && _mscode_npm_needs_shims \"$_sub\" && _shim=$(_mscode_npm_bin_dir); if [ -f \"$PREFIX/lib/node_modules/npm/bin/npm-cli.js\" ] && [ -f \"$PREFIX/bin/node\" ]; then if [ \"$_nb\" = 1 ] || [ -n \"$_shim\" ]; then ( [ \"$_nb\" = 1 ] && export npm_config_bin_links=false; [ -n \"$_shim\" ] && export PATH=\"$_shim:$PATH\"; elf \"$PREFIX/bin/node\" \"$PREFIX/lib/node_modules/npm/bin/npm-cli.js\" \"$@\" ); else elf \"$PREFIX/bin/node\" \"$PREFIX/lib/node_modules/npm/bin/npm-cli.js\" \"$@\"; fi; elif [ -f \"$PREFIX/bin/npm\" ]; then if [ \"$_nb\" = 1 ] || [ -n \"$_shim\" ]; then ( [ \"$_nb\" = 1 ] && export npm_config_bin_links=false; [ -n \"$_shim\" ] && export PATH=\"$_shim:$PATH\"; elf \"$PREFIX/bin/npm\" \"$@\" ); else elf \"$PREFIX/bin/npm\" \"$@\"; fi; else echo 'npm not installed — run: pkg install npm' >&2; return 127; fi; }\n");

        for (String a : ToyboxAppletsFragment.TOYBOX_APPLETS) {
            b.append(a).append("() { bb ").append(a).append(" \"$@\"; }\n");
        }

        if (bins != null) {
            for (File binFile : bins) {
                String name = binFile.getName();
                if (!ShellNameUtil.isValidShellName(name)) continue;
                if ("clang".equals(name) || "clang++".equals(name) || "git".equals(name) || "npm".equals(name)
                        || "java".equals(name) || "javac".equals(name) || "jar".equals(name)
                        || "kotlin".equals(name) || "kotlinr".equals(name)
                        || "kotlinc".equals(name) || "kotlinc-jvm".equals(name) || "kapt".equals(name)
                        || "dart".equals(name) || "dartaotruntime".equals(name)
                        || "gradle".equals(name) || "gradlew".equals(name)
                        || "apksigner".equals(name) || "d8".equals(name) || "dx".equals(name)) continue;
                String safePath = ShellNameUtil.shellSingleQuote(binFile.getAbsolutePath());
                b.append(name).append("() { elf '").append(safePath).append("' \"$@\"; }\n");
            }
        }

        File etc = new File(prefix, "etc");
        if (!etc.isDirectory()) etc.mkdirs();
        try (FileOutputStream fos = new FileOutputStream(new File(etc, "mscode_bash_env.sh"))) {
            fos.write(b.toString().getBytes("UTF-8"));
        } catch (IOException e) {
            Log.w(TAG, "mscode_bash_env.sh write failed: " + e.getMessage());
        }

        // readline inputrc — soft-wrap long lines (Termux-style, no '<' scroll marker)
        writeInputrc(etc);
    }

    /**
     * $PREFIX/etc/inputrc — used when INPUTRC is set and bash is the interactive shell.
     * horizontal-scroll-mode off ⇒ long input wraps to the next line instead of
     * scrolling with a '&lt;' marker (mksh has no equivalent option).
     */
    public static void writeInputrc(File etcDir) {
        if (etcDir == null) return;
        if (!etcDir.isDirectory() && !etcDir.mkdirs()) return;
        String content =
            "# MS Code readline config — match Termux line wrapping\n"
          + "set horizontal-scroll-mode Off\n"
          + "set horizontal-scroll-mode off\n"
          + "set enable-bracketed-paste on\n"
          + "set blink-matching-paren on\n"
          + "set colored-completion-prefix on\n"
          + "set show-all-if-ambiguous on\n"
          + "set completion-ignore-case on\n";
        try (FileOutputStream fos = new FileOutputStream(new File(etcDir, "inputrc"))) {
            fos.write(content.getBytes("UTF-8"));
        } catch (IOException e) {
            Log.w(TAG, "inputrc write failed: " + e.getMessage());
        }
    }
}
