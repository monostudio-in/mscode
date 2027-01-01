package com.editor.monostudio.terminal.initenv;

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
                        || "kotlin".equals(name) || "kotlinr".equals(name)
                        || "kotlinc".equals(name) || "kotlinc-jvm".equals(name) || "kapt".equals(name)
                        || "kotlin-language-server".equals(name) || "kotlin-ls-mscode".equals(name)
                        || "gradle".equals(name) || "gradlew".equals(name)
                        || "sdkmanager".equals(name) || "avdmanager".equals(name)
                        || "apksigner".equals(name) || "d8".equals(name) || "dx".equals(name)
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
        sb.append("_mscode_ensure_jdk_env() {\n");
        sb.append("  if [ -n \"$JAVA_HOME\" ] && [ -f \"$JAVA_HOME/bin/java\" ]; then\n");
        sb.append("    [ -d \"$JAVA_HOME/lib\" ] && case \":$LD_LIBRARY_PATH:\" in *\":$JAVA_HOME/lib:\"*) ;; *) export LD_LIBRARY_PATH=\"$JAVA_HOME/lib:$LD_LIBRARY_PATH\" ;; esac\n");
        sb.append("    [ -d \"$JAVA_HOME/lib/jli\" ] && case \":$LD_LIBRARY_PATH:\" in *\":$JAVA_HOME/lib/jli:\"*) ;; *) export LD_LIBRARY_PATH=\"$JAVA_HOME/lib/jli:$LD_LIBRARY_PATH\" ;; esac\n");
        sb.append("    [ -d \"$JAVA_HOME/lib/server\" ] && case \":$LD_LIBRARY_PATH:\" in *\":$JAVA_HOME/lib/server:\"*) ;; *) export LD_LIBRARY_PATH=\"$JAVA_HOME/lib/server:$LD_LIBRARY_PATH\" ;; esac\n");
        sb.append("    return 0\n");
        sb.append("  fi\n");
        sb.append("  for _jd in \"$PREFIX/lib/jvm/java-17-openjdk\" \"$PREFIX/lib/jvm/java-21-openjdk\" \"$PREFIX/opt/openjdk\" \"$PREFIX/lib/jvm/\"*; do\n");
        sb.append("    if [ -d \"$_jd\" ] && [ -f \"$_jd/bin/java\" ]; then\n");
        sb.append("      export JAVA_HOME=\"$_jd\"\n");
        sb.append("      [ -d \"$_jd/lib\" ] && export LD_LIBRARY_PATH=\"$_jd/lib:$LD_LIBRARY_PATH\"\n");
        sb.append("      [ -d \"$_jd/lib/jli\" ] && export LD_LIBRARY_PATH=\"$_jd/lib/jli:$LD_LIBRARY_PATH\"\n");
        sb.append("      [ -d \"$_jd/lib/server\" ] && export LD_LIBRARY_PATH=\"$_jd/lib/server:$LD_LIBRARY_PATH\"\n");
        sb.append("      return 0\n");
        sb.append("    fi\n");
        sb.append("  done\n");
        sb.append("  return 1\n");
        sb.append("}\n");
        sb.append("java() { _mscode_jdk_tool java \"$@\"; }\n");
        sb.append("javac() { _mscode_jdk_tool javac \"$@\"; }\n");
        sb.append("jar() { _mscode_jdk_tool jar \"$@\"; }\n");
        // Helper for JVM-backed shell scripts (gradle, gradlew, apksigner, d8, dx, etc.):
        // running the script under _mscode_proot ensures child `$JAVA_HOME/bin/java`
        // invocations resolve /proc/self/exe cleanly instead of failing with linker64 absolute-path error.
        sb.append("_mscode_jvm_script() {\n");
        sb.append("  _sc=\"$1\"; shift\n");
        sb.append("  _mscode_ensure_jdk_env\n");
        sb.append("  _interp=\"/system/bin/sh\"\n");
        sb.append("  _shline=$(head -n 1 \"$_sc\" 2>/dev/null)\n");
        sb.append("  case \"$_shline\" in\n");
        sb.append("    *bash*) [ -f \"$PREFIX/bin/bash\" ] && _interp=\"$PREFIX/bin/bash\" ;;\n");
        sb.append("  esac\n");
        sb.append("  if [ -n \"$MSCODE_PROOT\" ] && [ -f \"$MSCODE_PROOT\" ]; then\n");
        sb.append("    _mscode_proot \"$_interp\" \"$_sc\" \"$@\"\n");
        sb.append("  elif [ \"$_interp\" = \"/system/bin/sh\" ]; then\n");
        sb.append("    /system/bin/sh \"$_sc\" \"$@\"\n");
        sb.append("  else\n");
        sb.append("    elf \"$_interp\" \"$_sc\" \"$@\"\n");
        sb.append("  fi\n");
        sb.append("}\n");
        // Kotlin CLI (kotlinc, kotlin, kotlinr, kotlinc-jvm, kapt):
        // Termux's opt/kotlin/bin/kotlinc is a bash-only script (declare -a, BASH_SOURCE, <<<, [[ =~ ]])
        // with a /data/data/com.termux shebang, so running it under /system/bin/sh (mksh) fails immediately.
        // Invoke our proot-safe java() directly with Kotlin's compiler/runner jars — pure POSIX sh, zero bash dependency.
        sb.append("_mscode_kotlin_exec() {\n");
        sb.append("  _kmode=\"$1\"; shift\n");
        sb.append("  _kh=\"${KOTLIN_HOME:-}\"\n");
        sb.append("  if [ -z \"$_kh\" ] || [ ! -f \"$_kh/lib/kotlin-compiler.jar\" ]; then\n");
        sb.append("    if [ -f \"$PREFIX/opt/kotlin/lib/kotlin-compiler.jar\" ]; then _kh=\"$PREFIX/opt/kotlin\"\n");
        sb.append("    elif [ -f \"$PREFIX/share/kotlin/lib/kotlin-compiler.jar\" ]; then _kh=\"$PREFIX/share/kotlin\"\n");
        sb.append("    fi\n");
        sb.append("  fi\n");
        sb.append("  if [ -z \"$_kh\" ] || [ ! -f \"$_kh/lib/kotlin-compiler.jar\" ]; then\n");
        sb.append("    echo \"kotlin not installed — run: pkg install kotlin\" >&2; return 127\n");
        sb.append("  fi\n");
        sb.append("  export KOTLIN_HOME=\"$_kh\"\n");
        sb.append("  _mscode_ensure_jdk_env\n");
        sb.append("  _ktmp=\"${TMPDIR:-$PREFIX/tmp}\"; mkdir -p \"$_ktmp\" 2>/dev/null || true\n");
        sb.append("  _jopts=\"${JAVA_OPTS:--Xmx512M -Xms64M -XX:+TieredCompilation -XX:TieredStopAtLevel=1}\"\n");
        sb.append("  _kextra=\"-Dkotlin.colors.enabled=false -Djansi.mode=strip -Djansi.passthrough=true -Djansi.graceful=true -Dorg.fusesource.jansi.Ansi.disable=true\"\n");
        sb.append("  case \"${JAVA_HOME:-}\" in\n");
        sb.append("    *java-24*|*java-25*|*java-26*) _kextra=\"$_kextra --enable-native-access=ALL-UNNAMED --sun-misc-unsafe-memory-access=allow\" ;;\n");
        sb.append("  esac\n");
        sb.append("  _has_jflag=0\n");
        sb.append("  for _ka in \"$@\"; do\n");
        sb.append("    case \"$_ka\" in -D*|-J*) _has_jflag=1; break ;; esac\n");
        sb.append("  done\n");
        sb.append("  if [ \"$_has_jflag\" = 1 ]; then\n");
        sb.append("    _kn=$#\n");
        sb.append("    while [ \"$_kn\" -gt 0 ]; do\n");
        sb.append("      _karg=\"$1\"; shift; _kn=$((_kn - 1))\n");
        sb.append("      case \"$_karg\" in\n");
        sb.append("        -D*) _kextra=\"$_kextra $_karg\" ;;\n");
        sb.append("        -J?*) _kextra=\"$_kextra ${_karg#-J}\" ;;\n");
        sb.append("        -J) echo 'error: empty -J argument' >&2; return 1 ;;\n");
        sb.append("        *) set -- \"$@\" \"$_karg\" ;;\n");
        sb.append("      esac\n");
        sb.append("    done\n");
        sb.append("  fi\n");
        sb.append("  if [ \"$_kmode\" = \"runner\" ]; then\n");
        sb.append("    java $_jopts $_kextra -Djava.io.tmpdir=\"$_ktmp\" -Dkotlin.home=\"$_kh\" -cp \"$_kh/lib/kotlin-runner.jar\" org.jetbrains.kotlin.runner.Main \"$@\"\n");
        sb.append("  else\n");
        sb.append("    _kcls=\"${KOTLIN_COMPILER:-org.jetbrains.kotlin.cli.jvm.K2JVMCompiler}\"\n");
        sb.append("    _kcp=\"$_kh/lib/kotlin-compiler.jar\"\n");
        sb.append("    [ -n \"${KOTLIN_TOOL:-}\" ] && _kcp=\"$_kcp:$_kh/lib/$KOTLIN_TOOL\"\n");
        sb.append("    if [ -f \"$_kh/lib/kotlin-preloader.jar\" ]; then\n");
        sb.append("      java $_jopts $_kextra -Djava.io.tmpdir=\"$_ktmp\" -Dkotlin.home=\"$_kh\" -cp \"$_kh/lib/kotlin-preloader.jar\" org.jetbrains.kotlin.preloading.Preloader -cp \"$_kcp\" \"$_kcls\" \"$@\"\n");
        sb.append("    else\n");
        sb.append("      java $_jopts $_kextra -Djava.io.tmpdir=\"$_ktmp\" -Dkotlin.home=\"$_kh\" -cp \"$_kcp\" \"$_kcls\" \"$@\"\n");
        sb.append("    fi\n");
        sb.append("  fi\n");
        sb.append("}\n");
        sb.append("kotlin() { _mscode_kotlin_exec runner \"$@\"; }\n");
        sb.append("kotlinr() { _mscode_kotlin_exec runner \"$@\"; }\n");
        sb.append("kotlinc() { _mscode_kotlin_exec compiler \"$@\"; }\n");
        sb.append("alias 'kotlinc-jvm'=kotlinc\n");
        sb.append("kapt() { KOTLIN_TOOL=kotlin-annotation-processing-cli.jar KOTLIN_COMPILER=org.jetbrains.kotlin.kapt.cli.KaptCli _mscode_kotlin_exec compiler \"$@\"; }\n");
        sb.append("kotlin-language-server() {\n");
        sb.append("  _mscode_ensure_jdk_env\n");
        sb.append("  if [ -f \"$PREFIX/bin/kotlin-ls-mscode\" ]; then\n");
        sb.append("    . \"$PREFIX/bin/kotlin-ls-mscode\"\n");
        sb.append("  elif [ -f \"$PREFIX/share/kotlin-ls/server/bin/kotlin-language-server\" ]; then\n");
        sb.append("    _mscode_jvm_script \"$PREFIX/share/kotlin-ls/server/bin/kotlin-language-server\" \"$@\"\n");
        sb.append("  else\n");
        sb.append("    echo 'kotlin-language-server not installed — open a .kt file in terminal LSP mode to install' >&2; return 127\n");
        sb.append("  fi\n");
        sb.append("}\n");
        // Android SDK CLI wrappers: bypass upstream shell scripts (which call $JAVA_HOME/bin/java
        // directly and hit linker64 error) by building classpath and invoking our proot-safe java().
        sb.append("_mscode_android_cmdline_cp() {\n");
        sb.append("  _sdk=\"${ANDROID_HOME:-$PREFIX/share/android-sdk}\"\n");
        sb.append("  _lib=\"\"\n");
        sb.append("  if [ -d \"$_sdk/cmdline-tools/latest/lib\" ]; then _lib=\"$_sdk/cmdline-tools/latest/lib\"\n");
        sb.append("  else\n");
        sb.append("    for _d in \"$_sdk/cmdline-tools/\"*/lib; do [ -d \"$_d\" ] && _lib=\"$_d\" && break; done\n");
        sb.append("  fi\n");
        sb.append("  [ -n \"$_lib\" ] || return 1\n");
        sb.append("  find \"$_lib\" -name '*.jar' 2>/dev/null | tr '\\n' ':' | sed 's/:$//'\n");
        sb.append("}\n");
        sb.append("sdkmanager() {\n");
        sb.append("  _sdk=\"${ANDROID_HOME:-$PREFIX/share/android-sdk}\"\n");
        sb.append("  _cp=$(_mscode_android_cmdline_cp)\n");
        sb.append("  if [ -z \"$_cp\" ]; then\n");
        sb.append("    echo \"sdkmanager not installed in $_sdk/cmdline-tools/latest/lib\" >&2; return 127\n");
        sb.append("  fi\n");
        sb.append("  _has_root=0\n");
        sb.append("  for _a in \"$@\"; do case \"$_a\" in --sdk_root=*) _has_root=1 ;; esac; done\n");
        sb.append("  if [ \"$_has_root\" = 1 ]; then\n");
        sb.append("    java -cp \"$_cp\" com.android.sdklib.tool.sdkmanager.SdkManagerCli \"$@\"\n");
        sb.append("  else\n");
        sb.append("    java -cp \"$_cp\" com.android.sdklib.tool.sdkmanager.SdkManagerCli --sdk_root=\"$_sdk\" \"$@\"\n");
        sb.append("  fi\n");
        sb.append("}\n");
        sb.append("avdmanager() {\n");
        sb.append("  _cp=$(_mscode_android_cmdline_cp)\n");
        sb.append("  if [ -z \"$_cp\" ]; then\n");
        sb.append("    echo \"avdmanager not installed in ${ANDROID_HOME:-$PREFIX/share/android-sdk}/cmdline-tools/latest/lib\" >&2; return 127\n");
        sb.append("  fi\n");
        sb.append("  java -cp \"$_cp\" com.android.sdklib.tool.AvdManagerCli \"$@\"\n");
        sb.append("}\n");
        // Gradle / gradlew wrappers: run via _mscode_proot with mobile-safe JVM memory caps,
        // --no-daemon by default, and automatic ARM64 aapt2 override when $PREFIX/bin/aapt2 exists.
        sb.append("_mscode_gradlew_exec() {\n");
        sb.append("  _gr=\"$1\"; shift\n");
        sb.append("  if [ ! -f \"$_gr\" ]; then echo \"gradle script not found: $_gr\" >&2; return 127; fi\n");
        sb.append("  _mscode_ensure_jdk_env\n");
        sb.append("  export ANDROID_HOME=\"${ANDROID_HOME:-$PREFIX/share/android-sdk}\"\n");
        sb.append("  export ANDROID_SDK_ROOT=\"${ANDROID_SDK_ROOT:-$ANDROID_HOME}\"\n");
        sb.append("  export GRADLE_USER_HOME=\"${GRADLE_USER_HOME:-$HOME/.gradle}\"\n");
        sb.append("  _gtmp=\"${TMPDIR:-$PREFIX/tmp}\"; mkdir -p \"$_gtmp\" 2>/dev/null || true\n");
        sb.append("  export GRADLE_OPTS=\"${GRADLE_OPTS:--Xmx1024m -XX:MaxMetaspaceSize=384m -Dorg.gradle.daemon=false -Djava.io.tmpdir=$_gtmp}\"\n");
        sb.append("  _is_meta=0; _has_aapt=0; _has_daemon=0\n");
        sb.append("  for _a in \"$@\"; do\n");
        sb.append("    case \"$_a\" in\n");
        sb.append("      --version|-v|--help|-h|--stop|--status) _is_meta=1 ;;\n");
        sb.append("      *aapt2FromMavenOverride*) _has_aapt=1 ;;\n");
        sb.append("      --daemon|--no-daemon) _has_daemon=1 ;;\n");
        sb.append("    esac\n");
        sb.append("  done\n");
        sb.append("  _extra_aapt=\"\"; _extra_daemon=\"\"\n");
        sb.append("  if [ \"$_is_meta\" = 0 ]; then\n");
        sb.append("    if [ \"$_has_aapt\" = 0 ] && [ -f \"$PREFIX/bin/aapt2\" ]; then _extra_aapt=\"-Pandroid.aapt2FromMavenOverride=$PREFIX/bin/aapt2\"; fi\n");
        sb.append("    if [ \"$_has_daemon\" = 0 ] && [ \"${MSCODE_GRADLE_NO_DAEMON:-1}\" != \"0\" ]; then _extra_daemon=\"--no-daemon\"; fi\n");
        sb.append("  fi\n");
        sb.append("  if [ -n \"$_extra_aapt\" ] && [ -n \"$_extra_daemon\" ]; then\n");
        sb.append("    _mscode_jvm_script \"$_gr\" \"$_extra_daemon\" \"$_extra_aapt\" \"$@\"\n");
        sb.append("  elif [ -n \"$_extra_aapt\" ]; then\n");
        sb.append("    _mscode_jvm_script \"$_gr\" \"$_extra_aapt\" \"$@\"\n");
        sb.append("  elif [ -n \"$_extra_daemon\" ]; then\n");
        sb.append("    _mscode_jvm_script \"$_gr\" \"$_extra_daemon\" \"$@\"\n");
        sb.append("  else\n");
        sb.append("    _mscode_jvm_script \"$_gr\" \"$@\"\n");
        sb.append("  fi\n");
        sb.append("}\n");
        sb.append("gradlew() { _mscode_gradlew_exec \"./gradlew\" \"$@\"; }\n");
        sb.append("gradle() {\n");
        sb.append("  _gr=\"\"\n");
        sb.append("  if [ -f \"$PREFIX/opt/gradle/bin/gradle\" ]; then _gr=\"$PREFIX/opt/gradle/bin/gradle\"\n");
        sb.append("  elif [ -f \"$PREFIX/bin/gradle\" ]; then _gr=\"$PREFIX/bin/gradle\"; fi\n");
        sb.append("  if [ -z \"$_gr\" ]; then echo 'gradle not installed — run: pkg install gradle' >&2; return 127; fi\n");
        sb.append("  _mscode_gradlew_exec \"$_gr\" \"$@\"\n");
        sb.append("}\n");
        // Android dex / signing tools (may be shell wrappers calling java/dalvikvm or native ELFs)
        sb.append("_mscode_android_tool() {\n");
        sb.append("  _tn=\"$1\"; shift; _tb=\"$PREFIX/bin/$_tn\"\n");
        sb.append("  if [ ! -f \"$_tb\" ]; then echo \"$_tn not installed — run: pkg install $_tn\" >&2; return 127; fi\n");
        sb.append("  _shb=$(head -c 2 \"$_tb\" 2>/dev/null)\n");
        sb.append("  if [ \"$_shb\" = '#!' ]; then _mscode_jvm_script \"$_tb\" \"$@\"; else elf \"$_tb\" \"$@\"; fi\n");
        sb.append("}\n");
        sb.append("apksigner() { _mscode_android_tool apksigner \"$@\"; }\n");
        sb.append("d8() { _mscode_android_tool d8 \"$@\"; }\n");
        sb.append("dx() { _mscode_android_tool dx \"$@\"; }\n");
        // Compatibility aliases: Termux provides `node` (not `nodejs`) and npm/npx JS drivers under lib/node_modules/npm
        sb.append("nodejs() { if [ -f \"$PREFIX/bin/node\" ]; then elf \"$PREFIX/bin/node\" \"$@\"; else echo 'nodejs not installed — run: pkg install nodejs' >&2; return 127; fi; }\n");
        sb.append("_mscode_is_shared_storage() {\n");
        sb.append("  case \"${1:-$PWD}\" in\n");
        sb.append("    /storage/*|/sdcard|/sdcard/*|/mnt/user/*|/mnt/runtime/*|/mnt/media_rw/*) return 0 ;;\n");
        sb.append("    *) return 1 ;;\n");
        sb.append("  esac\n");
        sb.append("}\n");
        sb.append("_mscode_npm_needs_shims() {\n");
        sb.append("  case \"${1:-}\" in\n");
        sb.append("    install|i|add|ci|uninstall|un|rm|remove|init|config|cache|login|logout|whoami|view|info|search|ls|list|outdated|audit|doctor|version|-v|--version|help|-h|--help|pkg|prune|dedupe|update|up) return 1 ;;\n");
        sb.append("    *) return 0 ;;\n");
        sb.append("  esac\n");
        sb.append("}\n");
        sb.append("_mscode_npm_bin_dir() {\n");
        sb.append("  if [ -f \"$PREFIX/etc/mscode_npm_bins.js\" ] && [ -f \"$PREFIX/bin/node\" ]; then\n");
        sb.append("    elf \"$PREFIX/bin/node\" \"$PREFIX/etc/mscode_npm_bins.js\" 2>/dev/null || true\n");
        sb.append("  fi\n");
        sb.append("}\n");
        sb.append("npm() {\n");
        sb.append("  _npm_shared=0\n");
        sb.append("  _npm_explicit_bl=0\n");
        sb.append("  _npm_sub=\"\"\n");
        sb.append("  if _mscode_is_shared_storage \"$PWD\"; then _npm_shared=1; fi\n");
        sb.append("  for _a in \"$@\"; do\n");
        sb.append("    if [ -z \"$_npm_sub\" ]; then\n");
        sb.append("      case \"$_a\" in -*) ;; *) _npm_sub=\"$_a\" ;; esac\n");
        sb.append("    fi\n");
        sb.append("    case \"$_a\" in\n");
        sb.append("      --bin-links|--bin-links=*|--no-bin-links) _npm_explicit_bl=1 ;;\n");
        sb.append("      /storage/*|/sdcard|/sdcard/*|/mnt/user/*|/mnt/runtime/*|/mnt/media_rw/*) _npm_shared=1 ;;\n");
        sb.append("      --prefix=/storage/*|--prefix=/sdcard*|-C/storage/*|-C/sdcard*) _npm_shared=1 ;;\n");
        sb.append("    esac\n");
        sb.append("  done\n");
        sb.append("  _npm_no_bl=0\n");
        sb.append("  if [ \"$_npm_shared\" = 1 ] && [ \"$_npm_explicit_bl\" = 0 ] && [ -z \"${npm_config_bin_links+x}\" ]; then\n");
        sb.append("    _npm_no_bl=1\n");
        sb.append("  fi\n");
        sb.append("  _npm_shim=\"\"\n");
        sb.append("  if [ \"$_npm_shared\" = 1 ] && _mscode_npm_needs_shims \"$_npm_sub\"; then\n");
        sb.append("    _npm_shim=$(_mscode_npm_bin_dir)\n");
        sb.append("  fi\n");
        sb.append("  if [ -f \"$PREFIX/lib/node_modules/npm/bin/npm-cli.js\" ] && [ -f \"$PREFIX/bin/node\" ]; then\n");
        sb.append("    if [ \"$_npm_no_bl\" = 1 ] || [ -n \"$_npm_shim\" ]; then\n");
        sb.append("      ( [ \"$_npm_no_bl\" = 1 ] && export npm_config_bin_links=false; [ -n \"$_npm_shim\" ] && export PATH=\"$_npm_shim:$PATH\"; elf \"$PREFIX/bin/node\" \"$PREFIX/lib/node_modules/npm/bin/npm-cli.js\" \"$@\" )\n");
        sb.append("    else\n");
        sb.append("      elf \"$PREFIX/bin/node\" \"$PREFIX/lib/node_modules/npm/bin/npm-cli.js\" \"$@\"\n");
        sb.append("    fi\n");
        sb.append("  elif [ -f \"$PREFIX/bin/npm\" ]; then\n");
        sb.append("    if [ \"$_npm_no_bl\" = 1 ] || [ -n \"$_npm_shim\" ]; then\n");
        sb.append("      ( [ \"$_npm_no_bl\" = 1 ] && export npm_config_bin_links=false; [ -n \"$_npm_shim\" ] && export PATH=\"$_npm_shim:$PATH\"; elf \"$PREFIX/bin/npm\" \"$@\" )\n");
        sb.append("    else\n");
        sb.append("      elf \"$PREFIX/bin/npm\" \"$@\"\n");
        sb.append("    fi\n");
        sb.append("  else\n");
        sb.append("    echo 'npm not installed — run: pkg install npm' >&2; return 127\n");
        sb.append("  fi\n");
        sb.append("}\n");
        sb.append("npx() {\n");
        sb.append("  _npx_shim=\"\"\n");
        sb.append("  if _mscode_is_shared_storage \"$PWD\"; then\n");
        sb.append("    _npx_shim=$(_mscode_npm_bin_dir)\n");
        sb.append("  fi\n");
        sb.append("  if [ -f \"$PREFIX/lib/node_modules/npm/bin/npx-cli.js\" ] && [ -f \"$PREFIX/bin/node\" ]; then\n");
        sb.append("    if [ -n \"$_npx_shim\" ]; then\n");
        sb.append("      ( export PATH=\"$_npx_shim:$PATH\"; elf \"$PREFIX/bin/node\" \"$PREFIX/lib/node_modules/npm/bin/npx-cli.js\" \"$@\" )\n");
        sb.append("    else\n");
        sb.append("      elf \"$PREFIX/bin/node\" \"$PREFIX/lib/node_modules/npm/bin/npx-cli.js\" \"$@\"\n");
        sb.append("    fi\n");
        sb.append("  elif [ -f \"$PREFIX/bin/npx\" ]; then\n");
        sb.append("    if [ -n \"$_npx_shim\" ]; then\n");
        sb.append("      ( export PATH=\"$_npx_shim:$PATH\"; elf \"$PREFIX/bin/npx\" \"$@\" )\n");
        sb.append("    else\n");
        sb.append("      elf \"$PREFIX/bin/npx\" \"$@\"\n");
        sb.append("    fi\n");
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
        sb.append("    java|kotlin|kt)\n");
        sb.append("      echo '=== [mscode-doctor] Java / Kotlin ==='\n");
        sb.append("      echo \"JAVA_HOME=$JAVA_HOME\"\n");
        sb.append("      java -version 2>&1 || return 1\n");
        sb.append("      if [ -f \"$PREFIX/bin/kotlinc\" ] || [ -f \"$PREFIX/opt/kotlin/bin/kotlinc\" ]; then kotlinc -version 2>&1; else echo 'kotlinc: not installed (pkg install kotlin)'; fi\n");
        sb.append("      ;;\n");
        sb.append("    android|sdk|gradle)\n");
        sb.append("      echo '=== [mscode-doctor] Android Build Environment ==='\n");
        sb.append("      echo \"JAVA_HOME=$JAVA_HOME\"\n");
        sb.append("      echo \"ANDROID_HOME=$ANDROID_HOME\"\n");
        sb.append("      echo \"GRADLE_USER_HOME=$GRADLE_USER_HOME\"\n");
        sb.append("      [ -f \"$PREFIX/bin/aapt2\" ] && echo \"aapt2: $(elf \"$PREFIX/bin/aapt2\" version 2>&1 | head -1)\" || echo 'aapt2: not installed (pkg install aapt2)'\n");
        sb.append("      [ -d \"$ANDROID_HOME/cmdline-tools/latest/lib\" ] && echo 'sdkmanager: ready' || echo 'sdkmanager: cmdline-tools not installed'\n");
        sb.append("      ls \"$ANDROID_HOME/platforms\" 2>/dev/null | sed 's/^/platform: /'\n");
        sb.append("      ;;\n");
        sb.append("    *)\n");
        sb.append("      echo 'usage: mscode-doctor [js|python|sql|java|kotlin|android]'\n");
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
        sb.append("      *[!a-zA-Z0-9_+.-]*|[0-9]*|elf|bb|pkg|mscode_wrap|runpfx|git|clang|clang++|cc|c++|gcc|g++|tcc|rustc|cargo|dart|dartaotruntime|java|javac|jar|kotlin|kotlinr|kotlinc|kotlinc-jvm|kapt|kotlin-language-server|kotlin-ls-mscode|gradle|gradlew|sdkmanager|avdmanager|apksigner|d8|dx) continue ;;\n");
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
