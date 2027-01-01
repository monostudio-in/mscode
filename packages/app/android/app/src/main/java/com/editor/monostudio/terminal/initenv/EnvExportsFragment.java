package com.editor.monostudio.terminal.initenv;

/**
 * Base exports: HOME, PREFIX, PATH, terminfo, certs, PS1 prompt.
 * First block of mscode_env.sh.
 */
public final class EnvExportsFragment {
    private EnvExportsFragment() {}

    public static void append(StringBuilder sb,
                              String safeHome, String safeTmp, String safePrefix,
                              String safeLib, String safeToybox, String safeHost) {
        sb.append("# MS Code native / Termux-style ENV (sourced by interactive sh)\n");
        sb.append("export HOME='").append(safeHome).append("'\n");
        sb.append("export TMPDIR='").append(safeTmp).append("'\n");
        sb.append("export PREFIX='").append(safePrefix).append("'\n");
        sb.append("export TERMUX_PREFIX='").append(safePrefix).append("'\n");
        sb.append("export TERMUX__PREFIX='").append(safePrefix).append("'\n");
        sb.append("_mscode_rootfs=\"${PREFIX%/usr}\"\n");
        sb.append("_mscode_datadir=\"${_mscode_rootfs%/files}\"\n");
        sb.append("_mscode_pkg=\"${_mscode_datadir##*/}\"\n");
        sb.append("export TERMUX__ROOTFS=\"$_mscode_rootfs\"\n");
        sb.append("export TERMUX_APP__DATA_DIR=\"$_mscode_datadir\"\n");
        sb.append("[ -n \"$_mscode_pkg\" ] && export TERMUX_APP__LEGACY_DATA_DIR=\"/data/data/$_mscode_pkg\"\n");
        sb.append("export TERMUX_EXEC__SYSTEM_LINKER_EXEC__MODE=enable\n");
        sb.append("export TERMUX_VERSION=mscode\n");
        sb.append("[ -d '").append(safePrefix).append("/lib/rustlib/src/rust/library' ] && export RUST_SRC_PATH='")
          .append(safePrefix).append("/lib/rustlib/src/rust/library'\n");
        sb.append("export TERM=xterm-256color\n");
        sb.append("export LANG=C.UTF-8\n");
        sb.append("export TERMINFO='").append(safePrefix).append("/share/terminfo'\n");
        sb.append("export TERMINFO_DIRS='").append(safePrefix).append("/share/terminfo'\n");
        sb.append("# fallback TERM if xterm-256color entry missing\n");
        sb.append("if [ ! -e \"$TERMINFO/x/xterm-256color\" ] && [ ! -e \"$TERMINFO/78/xterm-256color\" ]; then\n");
        sb.append("  if [ -e \"$TERMINFO/x/xterm\" ] || [ -e \"$TERMINFO/78/xterm\" ]; then\n");
        sb.append("    export TERM=xterm\n");
        sb.append("  else\n");
        sb.append("    export TERM=linux\n");
        sb.append("  fi\n");
        sb.append("fi\n");
        sb.append("export ANDROID_HOME=\"${ANDROID_HOME:-").append(safePrefix).append("/share/android-sdk}\"\n");
        sb.append("export ANDROID_SDK_ROOT=\"${ANDROID_SDK_ROOT:-$ANDROID_HOME}\"\n");
        sb.append("export GRADLE_USER_HOME=\"${GRADLE_USER_HOME:-$HOME/.gradle}\"\n");
        sb.append("[ -f '").append(safePrefix).append("/bin/aapt2' ] && export MSCODE_AAPT2='").append(safePrefix).append("/bin/aapt2'\n");
        sb.append("[ -d '").append(safePrefix).append("/opt/kotlin' ] && export KOTLIN_HOME='").append(safePrefix).append("/opt/kotlin'\n");
        sb.append("export PATH='/system/bin:/system/xbin:").append(safeLib).append(":")
          .append(safePrefix).append("/bin:")
          .append(safePrefix).append("/bin/applets:'\"$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools\"\n");
        sb.append("export LD_LIBRARY_PATH='").append(safePrefix).append("/lib:")
          .append(safePrefix).append("/lib/glibc:")
          .append(safeLib).append("'\n");
        sb.append("for _jh in '").append(safePrefix).append("/lib/jvm/java-17-openjdk' '")
          .append(safePrefix).append("/lib/jvm/java-21-openjdk' '")
          .append(safePrefix).append("/opt/openjdk' '")
          .append(safePrefix).append("/lib/jvm/'*; do\n");
        sb.append("  if [ -d \"$_jh\" ] && ( [ -f \"$_jh/bin/javac\" ] || [ -f \"$_jh/bin/java\" ] ); then\n");
        sb.append("    export JAVA_HOME=\"$_jh\"\n");
        sb.append("    [ -d \"$_jh/lib\" ] && export LD_LIBRARY_PATH=\"$_jh/lib:$LD_LIBRARY_PATH\"\n");
        sb.append("    [ -d \"$_jh/lib/server\" ] && export LD_LIBRARY_PATH=\"$_jh/lib/server:$LD_LIBRARY_PATH\"\n");
        sb.append("    [ -d \"$_jh/lib/jli\" ] && export LD_LIBRARY_PATH=\"$_jh/lib/jli:$LD_LIBRARY_PATH\"\n");
        sb.append("    break\n");
        sb.append("  fi\n");
        sb.append("done\n");
        sb.append("if [ -f '").append(safePrefix).append("/etc/tls/cert.pem' ]; then\n");
        sb.append("  export SSL_CERT_FILE='").append(safePrefix).append("/etc/tls/cert.pem'\n");
        sb.append("  export CURL_CA_BUNDLE='").append(safePrefix).append("/etc/tls/cert.pem'\n");
        sb.append("  export REQUESTS_CA_BUNDLE='").append(safePrefix).append("/etc/tls/cert.pem'\n");
        sb.append("  export PIP_CERT='").append(safePrefix).append("/etc/tls/cert.pem'\n");
        sb.append("  export GIT_SSL_CAINFO='").append(safePrefix).append("/etc/tls/cert.pem'\n");
        sb.append("elif [ -f '").append(safePrefix).append("/etc/ssl/certs/ca-certificates.crt' ]; then\n");
        sb.append("  export SSL_CERT_FILE='").append(safePrefix).append("/etc/ssl/certs/ca-certificates.crt'\n");
        sb.append("  export CURL_CA_BUNDLE=\"$SSL_CERT_FILE\"\n");
        sb.append("  export REQUESTS_CA_BUNDLE=\"$SSL_CERT_FILE\"\n");
        sb.append("  export PIP_CERT=\"$SSL_CERT_FILE\"\n");
        sb.append("  export GIT_SSL_CAINFO=\"$SSL_CERT_FILE\"\n");
        sb.append("fi\n");
        sb.append("export GIT_EXEC_PATH='").append(safePrefix).append("/libexec/git-core'\n");
        sb.append("export GIT_TEMPLATE_DIR='").append(safePrefix).append("/share/git-core/templates'\n");
        sb.append("export TOYBOX='").append(safeToybox).append("'\n");
        sb.append("export MSCODE_HOST='").append(safeHost).append("'\n");
        sb.append("_mscode_update_cwd() {\n");
        sb.append("  _cwd=$PWD\n");
        sb.append("  if [ \"$_cwd\" = \"$HOME\" ]; then\n");
        sb.append("    _cwd='~'\n");
        sb.append("  elif [ \"${_cwd#$HOME/}\" != \"$_cwd\" ]; then\n");
        sb.append("    _under=\"${_cwd#$HOME/}\"\n");
        sb.append("    case \"$_under\" in\n");
        sb.append("      */*/*)\n");
        sb.append("        _b=${_under##*/}\n");
        sb.append("        _rest=${_under%/*}\n");
        sb.append("        _a=${_rest##*/}\n");
        sb.append("        _cwd=\"~/.../$_a/$_b\"\n");
        sb.append("        ;;\n");
        sb.append("      *)\n");
        sb.append("        _cwd=\"~/$_under\"\n");
        sb.append("        ;;\n");
        sb.append("    esac\n");
        sb.append("  else\n");
        sb.append("    case \"$_cwd\" in\n");
        sb.append("      /*/*/*/*)\n");
        sb.append("        _b=${_cwd##*/}\n");
        sb.append("        _rest=${_cwd%/*}\n");
        sb.append("        _a=${_rest##*/}\n");
        sb.append("        _cwd=\"/.../$_a/$_b\"\n");
        sb.append("        ;;\n");
        sb.append("    esac\n");
        sb.append("  fi\n");
        sb.append("  _MSCODE_CWD=\"$_cwd\"\n");
        sb.append("}\n");
        sb.append("_mscode_short_cwd() { _mscode_update_cwd; printf '%s' \"$_MSCODE_CWD\"; }\n");
        sb.append("_mscode_update_cwd\n");
        sb.append("if [ -n \"$BASH_VERSION\" ]; then\n");
        sb.append("  PROMPT_COMMAND='_mscode_update_cwd'\n");
        sb.append("  PS1='\\[\\033[1;32m\\]${MSCODE_HOST}\\[\\033[0m\\]: \\[\\033[1;34m\\]${_MSCODE_CWD}\\[\\033[0m\\] $ '\n");
        sb.append("else\n");
        sb.append("  _mscode_p1=$( ( exec -a printf \"$TOYBOX\" '\\001\\r\\001\\033[1;32m\\001' ) 2>/dev/null || printf '\\001\\r\\001\\033[1;32m\\001' )\n");
        sb.append("  _mscode_p2=$( ( exec -a printf \"$TOYBOX\" '\\001\\033[0m\\001: \\001\\033[1;34m\\001' ) 2>/dev/null || printf '\\001\\033[0m\\001: \\001\\033[1;34m\\001' )\n");
        sb.append("  _mscode_p3=$( ( exec -a printf \"$TOYBOX\" '\\001\\033[0m\\001 $ ' ) 2>/dev/null || printf '\\001\\033[0m\\001 $ ' )\n");
        sb.append("  PS1=\"${_mscode_p1}\"'${MSCODE_HOST}'\"${_mscode_p2}\"'$(_mscode_short_cwd)'\"${_mscode_p3}\"\n");
        sb.append("fi\n");
        sb.append("export ANDROID_DATA=/data\n");
        sb.append("export ANDROID_ROOT=/system\n");
        sb.append("export ANDROID_STORAGE=/storage\n");
        sb.append("export SHELL=/system/bin/sh\n");
        sb.append("export npm_config_script_shell=/system/bin/sh\n");
        sb.append("export npm_config_prefix='").append(safePrefix).append("'\n");
        sb.append("if [ -f '").append(safePrefix).append("/etc/mscode_node_preload.cjs' ]; then\n");
        sb.append("  case \"${NODE_OPTIONS:-}\" in\n");
        sb.append("    *mscode_node_preload.cjs*) ;;\n");
        sb.append("    *) export NODE_OPTIONS=\"${NODE_OPTIONS:+$NODE_OPTIONS }--require ").append(safePrefix).append("/etc/mscode_node_preload.cjs\" ;;\n");
        sb.append("  esac\n");
        sb.append("fi\n");
        sb.append("export BASH_ENV='").append(safePrefix).append("/etc/mscode_bash_env.sh'\n");
        // Line wrap like Termux — only emit escape sequences when stdout is an interactive TTY
        // so backgroundExecute / LSP / Doctor captures never get polluted with [?7h.
        sb.append("if [ -t 1 ]; then\n");
        sb.append("  printf '\\033[?7h' 2>/dev/null || true\n");
        sb.append("  if [ -n \"$BASH_VERSION\" ]; then\n");
        sb.append("    shopt -s checkwinsize 2>/dev/null || true\n");
        sb.append("    bind 'set horizontal-scroll-mode off' 2>/dev/null || true\n");
        sb.append("    bind 'set horizontal-scroll-mode Off' 2>/dev/null || true\n");
        sb.append("    bind 'set enable-bracketed-paste on' 2>/dev/null || true\n");
        sb.append("  fi\n");
        sb.append("  stty onlcr 2>/dev/null || true\n");
        sb.append("fi\n");
        sb.append("\n");
    }
}
