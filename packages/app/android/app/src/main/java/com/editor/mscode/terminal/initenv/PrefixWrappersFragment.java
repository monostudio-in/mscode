package com.editor.mscode.terminal.initenv;

import java.io.File;
import java.util.Set;

/**
 * Static PREFIX/bin wrappers (Java-side scan — no shell for-loop at session start).
 */
public final class PrefixWrappersFragment {
    private PrefixWrappersFragment() {}

    /**
     * @param bins   result of prefix/bin listFiles (may be null)
     * @param skip   names already claimed by toybox applets
     */
    public static void append(StringBuilder sb, File[] bins, Set<String> skip) {
        sb.append("# PREFIX wrappers (static, generated at env-write time)\n");
        if (bins != null) {
            int wrapped = 0;
            for (File binFile : bins) {
                String name = binFile.getName();
                if (!ShellNameUtil.isValidShellName(name)) continue;
                if (skip != null && skip.contains(name)) continue;
                if ("clang".equals(name) || "clang++".equals(name) || "tcc".equals(name)
                        || "gcc".equals(name) || "g++".equals(name)
                        || "cc".equals(name) || "c++".equals(name)
                        || "rustc".equals(name) || "cargo".equals(name)
                        || "dart".equals(name) || "dartaotruntime".equals(name)
                        || "java".equals(name) || "javac".equals(name) || "jar".equals(name)
                        || "git".equals(name)) continue;
                if (name.startsWith("clang-")) continue;
                String safePath = ShellNameUtil.shellSingleQuote(binFile.getAbsolutePath());
                sb.append(name).append("() { elf '").append(safePath).append("' \"$@\"; }\n");
                wrapped++;
            }
            sb.append("# wrapped ").append(String.valueOf(wrapped)).append(" PREFIX tools\n");
        }
        // Dart SDK: Dart's dartdev reads /proc/self/exe (Platform.resolvedExecutable) to locate
        // the SDK bin directory; under bare linker64, /proc/self/exe is /system/bin/linker64
        // causing PathAccessException on /bin/. Running via _mscode_proot virtualizes /proc/self/exe.
        sb.append("dart() {\n");
        sb.append("  _db=\"\"\n");
        sb.append("  if [ -f \"$PREFIX/lib/dart-sdk/bin/dart\" ]; then _db=\"$PREFIX/lib/dart-sdk/bin/dart\"\n");
        sb.append("  elif [ -f \"$PREFIX/bin/dart\" ]; then _db=\"$PREFIX/bin/dart\"; fi\n");
        sb.append("  if [ -z \"$_db\" ]; then\n");
        sb.append("    echo 'dart not installed — run: pkg install dart' >&2; return 127\n");
        sb.append("  fi\n");
        sb.append("  if [ -n \"$MSCODE_PROOT\" ] && [ -f \"$MSCODE_PROOT\" ]; then\n");
        sb.append("    _mscode_proot \"$_db\" \"$@\"\n");
        sb.append("  else\n");
        sb.append("    elf \"$_db\" \"$@\"\n");
        sb.append("  fi\n");
        sb.append("}\n");
        sb.append("dartaotruntime() {\n");
        sb.append("  if [ -f \"$PREFIX/lib/dart-sdk/bin/dartaotruntime\" ]; then\n");
        sb.append("    elf \"$PREFIX/lib/dart-sdk/bin/dartaotruntime\" \"$@\"\n");
        sb.append("  elif [ -f \"$PREFIX/bin/dartaotruntime\" ]; then\n");
        sb.append("    elf \"$PREFIX/bin/dartaotruntime\" \"$@\"\n");
        sb.append("  else\n");
        sb.append("    echo 'dartaotruntime not installed — run: pkg install dart' >&2; return 127\n");
        sb.append("  fi\n");
        sb.append("}\n");
        // OpenJDK: libjli.so calls execv("/proc/self/exe") & reads /proc/self/exe for JAVA_HOME.
        // Under bare linker64 this fails with `error: expected absolute path: "-version"`.
        // Running via _mscode_proot virtualizes /proc/self/exe to $JAVA_HOME/bin/<tool>.
        sb.append("_mscode_jdk_exec() {\n");
        sb.append("  _jb=\"$1\"; shift\n");
        sb.append("  if [ -n \"$MSCODE_PROOT\" ] && [ -f \"$MSCODE_PROOT\" ]; then\n");
        sb.append("    _mscode_proot \"$_jb\" \"$@\"\n");
        sb.append("  else\n");
        sb.append("    elf \"$_jb\" \"$@\"\n");
        sb.append("  fi\n");
        sb.append("}\n");
        sb.append("_mscode_jdk_tool() {\n");
        sb.append("  _t=\"$1\"; shift\n");
        sb.append("  if [ -n \"$JAVA_HOME\" ] && [ -f \"$JAVA_HOME/bin/$_t\" ]; then\n");
        sb.append("    [ -d \"$JAVA_HOME/lib\" ] && export LD_LIBRARY_PATH=\"$JAVA_HOME/lib:$LD_LIBRARY_PATH\"\n");
        sb.append("    [ -d \"$JAVA_HOME/lib/jli\" ] && export LD_LIBRARY_PATH=\"$JAVA_HOME/lib/jli:$LD_LIBRARY_PATH\"\n");
        sb.append("    [ -d \"$JAVA_HOME/lib/server\" ] && export LD_LIBRARY_PATH=\"$JAVA_HOME/lib/server:$LD_LIBRARY_PATH\"\n");
        sb.append("    _mscode_jdk_exec \"$JAVA_HOME/bin/$_t\" \"$@\"; return $?\n");
        sb.append("  fi\n");
        sb.append("  for _jd in \"$PREFIX/lib/jvm/java-17-openjdk\" \"$PREFIX/lib/jvm/java-21-openjdk\" \"$PREFIX/opt/openjdk\" \"$PREFIX/lib/jvm/\"*; do\n");
        sb.append("    if [ -f \"$_jd/bin/$_t\" ]; then\n");
        sb.append("      export JAVA_HOME=\"$_jd\"\n");
        sb.append("      [ -d \"$_jd/lib\" ] && export LD_LIBRARY_PATH=\"$_jd/lib:$LD_LIBRARY_PATH\"\n");
        sb.append("      [ -d \"$_jd/lib/jli\" ] && export LD_LIBRARY_PATH=\"$_jd/lib/jli:$LD_LIBRARY_PATH\"\n");
        sb.append("      [ -d \"$_jd/lib/server\" ] && export LD_LIBRARY_PATH=\"$_jd/lib/server:$LD_LIBRARY_PATH\"\n");
        sb.append("      _mscode_jdk_exec \"$_jd/bin/$_t\" \"$@\"; return $?\n");
        sb.append("    fi\n");
        sb.append("  done\n");
        sb.append("  if [ -f \"$PREFIX/bin/$_t\" ]; then _mscode_jdk_exec \"$PREFIX/bin/$_t\" \"$@\"; return $?; fi\n");
        sb.append("  echo \"$_t not installed — run: pkg install openjdk-17\" >&2; return 127\n");
        sb.append("}\n");
        sb.append("java() { _mscode_jdk_tool java \"$@\"; }\n");
        sb.append("javac() { _mscode_jdk_tool javac \"$@\"; }\n");
        sb.append("jar() { _mscode_jdk_tool jar \"$@\"; }\n");
        // Compatibility aliases: Termux provides `node` (not `nodejs`) and npm/npx JS drivers under lib/node_modules/npm
        sb.append("nodejs() { if [ -f \"$PREFIX/bin/node\" ]; then elf \"$PREFIX/bin/node\" \"$@\"; else echo 'nodejs not installed — run: pkg install nodejs' >&2; return 127; fi; }\n");
        sb.append("npm() {\n");
        sb.append("  if [ -f \"$PREFIX/lib/node_modules/npm/bin/npm-cli.js\" ] && [ -f \"$PREFIX/bin/node\" ]; then\n");
        sb.append("    elf \"$PREFIX/bin/node\" \"$PREFIX/lib/node_modules/npm/bin/npm-cli.js\" \"$@\"\n");
        sb.append("  elif [ -f \"$PREFIX/bin/npm\" ]; then\n");
        sb.append("    elf \"$PREFIX/bin/npm\" \"$@\"\n");
        sb.append("  else\n");
        sb.append("    echo 'npm not installed — run: pkg install npm' >&2; return 127\n");
        sb.append("  fi\n");
        sb.append("}\n");
        sb.append("npx() {\n");
        sb.append("  if [ -f \"$PREFIX/lib/node_modules/npm/bin/npx-cli.js\" ] && [ -f \"$PREFIX/bin/node\" ]; then\n");
        sb.append("    elf \"$PREFIX/bin/node\" \"$PREFIX/lib/node_modules/npm/bin/npx-cli.js\" \"$@\"\n");
        sb.append("  elif [ -f \"$PREFIX/bin/npx\" ]; then\n");
        sb.append("    elf \"$PREFIX/bin/npx\" \"$@\"\n");
        sb.append("  else\n");
        sb.append("    echo 'npx not installed — run: pkg install npm' >&2; return 127\n");
        sb.append("  fi\n");
        sb.append("}\n");
        // git: prefer native via LD_PRELOAD=libtermux-exec.so; fall back to _mscode_proot only if opted in
        sb.append("git() {\n");
        sb.append("  if [ ! -f \"$PREFIX/bin/git\" ]; then\n");
        sb.append("    echo 'git not installed — run: pkg install git' >&2\n");
        sb.append("    return 127\n");
        sb.append("  fi\n");
        sb.append("  if [ -n \"$MSCODE_PROOT\" ] && [ -f \"$MSCODE_PROOT\" ]; then\n");
        sb.append("    _mscode_proot \"$PREFIX/bin/git\" \"$@\"\n");
        sb.append("  else\n");
        sb.append("    elf \"$PREFIX/bin/git\" \"$@\"\n");
        sb.append("  fi\n");
        sb.append("}\n");
        // Interactive 4-step doctor helper for quick terminal forensics (readelf -d + LD_DEBUG=libs + hello + child-exec)
        sb.append("mscode-doctor() {\n");
        sb.append("  _t=\"${1:-js}\"\n");
        sb.append("  _dg() { if [ -x /system/bin/grep ]; then /system/bin/grep \"$@\"; else bb grep \"$@\"; fi; }\n");
        sb.append("  _dh() { if [ -x /system/bin/head ]; then /system/bin/head \"$@\"; else bb head \"$@\"; fi; }\n");
        sb.append("  case \"$_t\" in\n");
        sb.append("    js|node|nodejs|ts)\n");
        sb.append("      echo '=== [mscode-doctor] JS/TS (node) ==='\n");
        sb.append("      [ -f \"$PREFIX/bin/node\" ] || { echo '[MISSING_PACKAGE] node not installed'; return 127; }\n");
        sb.append("      echo '-- Step 1a: readelf -d node --'\n");
        sb.append("      if [ -f \"$PREFIX/bin/llvm-readelf\" ]; then elf \"$PREFIX/bin/llvm-readelf\" -d \"$PREFIX/bin/node\" 2>&1 | _dg -E 'NEEDED|RPATH|RUNPATH' || true;\n");
        sb.append("      elif [ -f \"$PREFIX/bin/readelf\" ]; then elf \"$PREFIX/bin/readelf\" -d \"$PREFIX/bin/node\" 2>&1 | _dg -E 'NEEDED|RPATH|RUNPATH' || true;\n");
        sb.append("      else echo '(readelf not installed)'; fi\n");
        sb.append("      echo '-- Step 1b: LD_DEBUG=libs node --version (libc++) --'\n");
        sb.append("      ( export LD_DEBUG=libs; elf \"$PREFIX/bin/node\" --version ) 2>&1 | _dg -E 'libc\\+\\+|CANNOT LINK|cannot locate' | _dh -n 20\n");
        sb.append("      echo '-- Step 2: Version --'\n");
        sb.append("      elf \"$PREFIX/bin/node\" --version || return 1\n");
        sb.append("      echo '-- Step 3: Hello-World --'\n");
        sb.append("      elf \"$PREFIX/bin/node\" -e \"console.log('MSCODE_OK_' + (21*2))\" || return 1\n");
        sb.append("      echo '-- Step 4: Child-Process execSync --'\n");
        sb.append("      elf \"$PREFIX/bin/node\" -e \"const {execSync}=require('child_process'); const l=process.env.MSCODE_LINKER||''; const c=l?('\\\"'+l+'\\\" \\\"'+process.env.PREFIX+'/bin/node\\\" -e \\\"console.log(42)\\\"'):'\\\"'+process.env.PREFIX+'/bin/node\\\" -e \\\"console.log(42)\\\"'; console.log('CHILD_' + execSync(c).toString().trim())\" || return 1\n");
        sb.append("      ;;\n");
        sb.append("    py|python)\n");
        sb.append("      echo '=== [mscode-doctor] Python ==='\n");
        sb.append("      elf \"$PREFIX/bin/python\" --version && elf \"$PREFIX/bin/python\" -c \"import os,subprocess,sys; l=os.environ.get('MSCODE_LINKER',''); cmd=([l,sys.executable] if l else [sys.executable])+['-c','print(42)']; print('CHILD_'+subprocess.check_output(cmd,text=True).strip())\"\n");
        sb.append("      ;;\n");
        sb.append("    sql|sqlite)\n");
        sb.append("      echo '=== [mscode-doctor] SQLite ==='\n");
        sb.append("      elf \"$PREFIX/bin/sqlite3\" --version && elf \"$PREFIX/bin/sqlite3\" :memory: \"SELECT 'MSCODE_OK_42';\"\n");
        sb.append("      ;;\n");
        sb.append("    *)\n");
        sb.append("      echo 'usage: mscode-doctor [js|python|sql]'\n");
        sb.append("      ;;\n");
        sb.append("  esac\n");
        sb.append("}\n");
        // Dynamic wrap ONLY after pkg install (same-session). Do NOT call at session
        // start — shell "for f in $PREFIX/bin/*; eval …" is 10–30s (see ai old fix).
        // Session open uses the static wrappers above (Java-generated, stamp-cached).
        sb.append("mscode_wrap() {\n");
        sb.append("  [ -d \"$PREFIX/bin\" ] || return 0\n");
        sb.append("  _n=0\n");
        sb.append("  for _f in \"$PREFIX/bin\"/*; do\n");
        sb.append("    [ -f \"$_f\" ] || continue\n");
        sb.append("    _b=${_f##*/}\n");
        sb.append("    case \"$_b\" in\n");
        sb.append("      *[!a-zA-Z0-9_+.-]*|[0-9]*|elf|bb|pkg|mscode_wrap|runpfx|git|clang|clang++|cc|c++|gcc|g++|tcc|rustc|cargo|dart|dartaotruntime|java|javac|jar) continue ;;\n");
        sb.append("    esac\n");
        // Skip if already a shell function (static wrapper from this env)
        sb.append("    case \"$(typeset -f \"$_b\" 2>/dev/null | head -1)\" in\n");
        sb.append("      *\"$_b\"*) continue ;;\n");
        sb.append("    esac\n");
        sb.append("    eval \"${_b}() { elf \\\"\\${PREFIX}/bin/${_b}\\\" \\\"\\$@\\\"; }\"\n");
        sb.append("    _n=$((_n+1))\n");
        sb.append("  done\n");
        sb.append("  [ \"$_n\" -gt 0 ] && echo \"[mscode] wrapped $_n new tools\" >&2\n");
        sb.append("  return 0\n");
        sb.append("}\n");
        sb.append("\n");
    }
}
