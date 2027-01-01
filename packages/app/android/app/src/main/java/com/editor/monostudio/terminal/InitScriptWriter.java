package com.editor.monostudio.terminal;

import com.editor.monostudio.terminal.initenv.SessionInitWriter;
import com.editor.monostudio.terminal.initenv.SharedEnvBuilder;
import com.editor.monostudio.terminal.initenv.SharedEnvCache;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * Facade for terminal init / shared env scripts.
 * <ul>
 *   <li>{@link #write} — native (Bionic + $PREFIX) thin session ENV</li>
 *   <li>{@link #writeProot} — Alpine guest init (apk / profile / bash)</li>
 * </ul>
 */
public class InitScriptWriter {

    private final RootfsManager rootfs;
    private final SharedEnvCache sharedCache;
    private final SessionInitWriter sessionWriter;
    private final SharedEnvBuilder sharedBuilder;

    public InitScriptWriter(RootfsManager rootfs) {
        this.rootfs = rootfs;
        this.sharedCache = new SharedEnvCache(rootfs);
        this.sessionWriter = new SessionInitWriter(rootfs, sharedCache);
        this.sharedBuilder = new SharedEnvBuilder(rootfs);
    }

    /** Thin per-session ENV — sources cached mscode_env.sh + cwd/banner (native). */
    public void write(String outputPath, String projectCwd) throws IOException {
        sessionWriter.write(outputPath, projectCwd);
    }

    /**
     * Alpine / proot session init — runs inside the guest after proot starts.
     * Based on the old Alpine InitScriptWriter (assets alpine-*.zip path).
     */
    public void writeProot(String outputPath, String projectCwd) throws IOException {
        String hostname = rootfs.getStoredHostname();

        String safeCwd = (projectCwd != null && !projectCwd.isEmpty())
            ? projectCwd.replace("'", "'\\''")
            : "/root";

        String safeHost = hostname != null
            ? hostname.replace("'", "'\\''")
            : "mscode";

        String script =
            "#!/bin/sh\n" +
            "export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n" +
            "export HOME=/root\n" +
            "export TMPDIR=/tmp\n" +
            "export TERM=xterm-256color\n" +
            "export LANG=C.UTF-8\n" +
            "export PIP_BREAK_SYSTEM_PACKAGES=1\n" +
            "export MSCODE_EXEC_MODE=proot\n" +
            "mkdir -p /tmp /etc/profile.d /root\n" +
            // Guard Node.js os.networkInterfaces() against Android proot error 13 (EACCES)
            "if [ ! -f /root/.mscode-fix-net.js ]; then\n" +
            "  cat > /root/.mscode-fix-net.js << 'MSCODE_NETFIX_EOF'\n" +
            "const os = require('os');\n" +
            "const _origNI = os.networkInterfaces;\n" +
            "os.networkInterfaces = function () {\n" +
            "  try { return _origNI.call(os); } catch (e) {\n" +
            "    return { lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' }] };\n" +
            "  }\n" +
            "};\n" +
            "MSCODE_NETFIX_EOF\n" +
            "fi\n" +
            "case \" ${NODE_OPTIONS:-} \" in *'--require /root/.mscode-fix-net.js'*) ;; *) export NODE_OPTIONS=\"${NODE_OPTIONS:+$NODE_OPTIONS }--require /root/.mscode-fix-net.js\" ;; esac\n" +
            // DNS fallback
            "if [ ! -s /etc/resolv.conf ]; then\n" +
            "    echo 'nameserver 8.8.8.8' > /etc/resolv.conf\n" +
            "fi\n" +
            // First-run package install (optional; needs network)
            "if [ ! -f /root/.mscode_setup_done ]; then\n" +
            "    echo -e '\\e[34;1m[*]\\e[0m Alpine first-run setup...'\n" +
            "    if command -v apk >/dev/null 2>&1; then\n" +
            "      apk update -q && apk upgrade -q\n" +
            "      apk add -q bash gcompat glib nano 2>/dev/null || true\n" +
            "    fi\n" +
            "    touch /root/.mscode_setup_done\n" +
            "    clear\n" +
            "    echo -e '\\e[1;32m[+] Alpine Ready! (proot)\\e[0m'\n" +
            "fi\n" +
            // cd to project dir (Android paths are bind-mounted)
            "if [ -d '" + safeCwd + "' ]; then\n" +
            "    cd '" + safeCwd + "'\n" +
            "else\n" +
            "    cd /root\n" +
            "fi\n" +
            "MSCODE_HOST=$(cat /etc/mscode_hostname 2>/dev/null || echo '" + safeHost + "')\n" +
            "cat > /etc/inputrc << 'MSCODE_INPUTRC_EOF'\n" +
            "set horizontal-scroll-mode off\n" +
            "set enable-bracketed-paste on\n" +
            "set show-all-if-ambiguous on\n" +
            "MSCODE_INPUTRC_EOF\n" +
            "export INPUTRC=/etc/inputrc\n" +
            "cat > /etc/profile.d/mscode_prompt.sh << 'MSCODE_EOF'\n" +
            "MSCODE_HOST=$(cat /etc/mscode_hostname 2>/dev/null || echo localhost)\n" +
            "export PROMPT_DIRTRIM=2\n" +
            "if [ -n \"$BASH_VERSION\" ]; then\n" +
            "  shopt -s checkwinsize 2>/dev/null || true\n" +
            "  bind 'set horizontal-scroll-mode off' 2>/dev/null || true\n" +
            "  bind 'set enable-bracketed-paste on' 2>/dev/null || true\n" +
            "fi\n" +
            "PS1='\\[\\e[1;32m\\]${MSCODE_HOST}\\[\\e[0m\\]:\\[\\e[1;34m\\]\\w\\[\\e[0m\\]\\$ '\n" +
            "MSCODE_EOF\n" +
            // Stage & run ELF binaries / scripts invoked from noexec Android storage (/storage/*, /sdcard/*, /mnt/*)
            "cat > /etc/profile.d/mscode_noexec.sh << 'MSCODE_NOEXEC_EOF'\n" +
            "export TMPDIR=/tmp\n" +
            "run() {\n" +
            "  if [ $# -lt 1 ]; then\n" +
            "    echo 'usage: run <binary> [args...]' >&2\n" +
            "    return 1\n" +
            "  fi\n" +
            "  _run_bin=\"$1\"; shift\n" +
            "  case \"$_run_bin\" in\n" +
            "    /*) ;;\n" +
            "    ./*) _run_bin=\"$PWD/${_run_bin#./}\" ;;\n" +
            "    *) _run_bin=\"$PWD/$_run_bin\" ;;\n" +
            "  esac\n" +
            "  if [ ! -f \"$_run_bin\" ]; then\n" +
            "    echo \"run: not found: $_run_bin\" >&2\n" +
            "    return 127\n" +
            "  fi\n" +
            "  _tmpd=\"/tmp/.mscode_run\"\n" +
            "  mkdir -p \"$_tmpd\" 2>/dev/null || _tmpd=\"/tmp\"\n" +
            "  _run_copy=\"$_tmpd/run_${BASHPID:-$$}\"\n" +
            "  cp \"$_run_bin\" \"$_run_copy\" || return 1\n" +
            "  chmod 755 \"$_run_copy\" 2>/dev/null || true\n" +
            "  \"$_run_copy\" \"$@\"\n" +
            "  _st=$?\n" +
            "  rm -f \"$_run_copy\" 2>/dev/null || true\n" +
            "  return $_st\n" +
            "}\n" +
            "if [ -n \"$BASH_VERSION\" ] && case \"$-\" in *i*) true ;; *) false ;; esac; then\n" +
            "  _mscode_is_exec_file() {\n" +
            "    _hdr=$( (command head -c 4 \"$1\" 2>/dev/null || command dd if=\"$1\" bs=4 count=1 2>/dev/null) | command tr -d '\\000')\n" +
            "    case \"$_hdr\" in *ELF*|'#!'*) return 0 ;; *) return 1 ;; esac\n" +
            "  }\n" +
            "  _mscode_bash_noexec_hook() {\n" +
            "    [ -n \"$_MSCODE_IN_RUN_HOOK\" ] && return 0\n" +
            "    local _cmd=\"$BASH_COMMAND\"\n" +
            "    case \"$_cmd\" in\n" +
            "      */*) ;;\n" +
            "      *) return 0 ;;\n" +
            "    esac\n" +
            "    case \"$_cmd\" in\n" +
            "      \"\"|\\#*|if\\ *|for\\ *|while\\ *|until\\ *|case\\ *|function\\ *|*\\;*|*\\&\\&*|*\\|\\|*|*\\`*|*\\$\\(*) return 0 ;;\n" +
            "    esac\n" +
            "    local _tok=\n" +
            "    case \"$_cmd\" in\n" +
            "      \\\"*\\\"*) _tok=\"${_cmd#\\\"}\"; _tok=\"${_tok%%\\\"*}\" ;;\n" +
            "      \\'*\\'*) _tok=\"${_cmd#\\'}\"; _tok=\"${_tok%%\\'*}\" ;;\n" +
            "      *) _tok=\"${_cmd%%[[:space:]]*}\" ;;\n" +
            "    esac\n" +
            "    case \"$_tok\" in\n" +
            "      */*) ;;\n" +
            "      *) return 0 ;;\n" +
            "    esac\n" +
            "    local _abs=\"$_tok\"\n" +
            "    case \"$_abs\" in\n" +
            "      /*) ;;\n" +
            "      ./*) _abs=\"$PWD/${_abs#./}\" ;;\n" +
            "      *) _abs=\"$PWD/$_abs\" ;;\n" +
            "    esac\n" +
            "    [ -f \"$_abs\" ] || return 0\n" +
            "    case \"$_abs\" in\n" +
            "      /storage/*|/sdcard/*|/mnt/*) ;;\n" +
            "      *) [ -x \"$_abs\" ] && return 0 ;;\n" +
            "    esac\n" +
            "    _mscode_is_exec_file \"$_abs\" || return 0\n" +
            "    _MSCODE_IN_RUN_HOOK=1\n" +
            "    eval \"run $_cmd\"\n" +
            "    _MSCODE_IN_RUN_HOOK=\n" +
            "    return 1\n" +
            "  }\n" +
            "  shopt -s extdebug 2>/dev/null || true\n" +
            "  trap '_mscode_bash_noexec_hook' DEBUG\n" +
            "fi\n" +
            "MSCODE_NOEXEC_EOF\n" +
            // Ensure non-login interactive bash subshells also load the noexec helper
            "if ! grep -q 'mscode_noexec.sh' /root/.bashrc 2>/dev/null; then\n" +
            "  printf '\\n[ -r /etc/profile.d/mscode_noexec.sh ] && . /etc/profile.d/mscode_noexec.sh\\n' >> /root/.bashrc\n" +
            "fi\n" +
            "export PROMPT_DIRTRIM=2\n" +
            "export PS1='\\[\\e[1;32m\\]'" + "\"$MSCODE_HOST\"" +
                "'\\[\\e[0m\\]:\\[\\e[1;34m\\]\\w\\[\\e[0m\\]\\$ '\n" +
            "if [ ! -f /bin/bash ]; then\n" +
            "  export PS1='\\[\\e[1;32m\\]'" + "\"$MSCODE_HOST\"" +
                "'\\[\\e[0m\\]:\\[\\e[1;34m\\]$(pwd | awk -F/ '\\''{if (NF>3) print \"../\"$(NF-1)\"/\"$NF; else if (NF>=2) print $(NF-1)\"/\"$NF; else print $0}'\\'')\\[\\e[0m\\]\\$ '\n" +
            "fi\n" +
            "if [ -f /bin/bash ]; then\n" +
            "  exec /bin/bash --login\n" +
            "else\n" +
            "  export ENV=/etc/profile.d/mscode_noexec.sh\n" +
            "  exec /bin/ash\n" +
            "fi\n";

        File f = new File(outputPath);
        File parent = f.getParentFile();
        if (parent != null) parent.mkdirs();
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(script.getBytes("UTF-8"));
        }
        //noinspection ResultOfMethodCallIgnored
        f.setExecutable(true, false);
    }

    public void writeFullEnv(String outputPath, String projectCwd, boolean includeSessionBits)
            throws IOException {
        sharedBuilder.writeFullEnv(outputPath, projectCwd, includeSessionBits);
    }

    public void writeSharedEnv() throws IOException {
        sharedCache.ensureSharedEnv();
    }

    public void cleanup(String outputPath) {
        sessionWriter.cleanup(outputPath);
        // proot scripts live on the same path scheme
        new File(outputPath).delete();
    }

    public void invalidateSharedEnv() {
        sharedCache.invalidate();
    }
}
