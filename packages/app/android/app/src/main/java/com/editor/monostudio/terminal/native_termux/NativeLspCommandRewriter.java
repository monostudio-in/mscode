package com.editor.monostudio.terminal.native_termux;

/**
 * Rewrites Language Server CLI invocations for Android Native Termux ($PREFIX) execution.
 *
 * Keeps all Termux/bionic LSP launch scripts (pyright, typescript-language-server with
 * linker64 child_process preload, vscode-langservers-extracted HTML/CSS/JSON, clangd,
 * and jdtls-mscode) isolated from TerminalForegroundService and Alpine proot code.
 */
public final class NativeLspCommandRewriter {

    private NativeLspCommandRewriter() {}

    public static String rewrite(String shellCommand, String prefix) {
        if (shellCommand == null) return "";
        String s = shellCommand.trim();

        // 1) pyright (npm global under $PREFIX)
        if (s.startsWith("pyright-langserver") || s.contains("pyright-langserver")) {
            String js = prefix + "/lib/node_modules/pyright/dist/pyright-langserver.js";
            return "if [ -f \"" + js + "\" ]; then "
                 + "node \"" + js + "\" --stdio; "
                 + "else "
                 + "node \"$(npm root -g 2>/dev/null)/pyright/dist/pyright-langserver.js\" --stdio; "
                 + "fi";
        }

        // 2) typescript-language-server (classic TS 5.x tsserver.js + linker64 fork preload)
        if (s.startsWith("typescript-language-server") || s.contains("typescript-language-server")) {
            return buildTypeScriptLspScript(prefix);
        }

        // 3) vscode-html-language-server
        if (s.startsWith("vscode-html-language-server") || s.contains("vscode-html-language-server")) {
            return buildHtmlLspScript(prefix);
        }

        // 4) vscode-css-language-server
        if (s.startsWith("vscode-css-language-server") || s.contains("vscode-css-language-server")) {
            return buildExtractedWebLspScript(
                prefix,
                "vscode-css-language-server",
                "lib/css-language-server/node/cssServerMain.js",
                "css"
            );
        }

        // 5) vscode-json-language-server
        if (s.startsWith("vscode-json-language-server") || s.contains("vscode-json-language-server")) {
            return buildExtractedWebLspScript(
                prefix,
                "vscode-json-language-server",
                "lib/json-language-server/node/jsonServerMain.js",
                "json"
            );
        }

        // 6) clangd — real ELF under $PREFIX/bin; must run via linker (targetSdk > 28)
        if (s.startsWith("clangd") || s.matches("(?s).*\\bclangd\\b.*")) {
            String clangd = prefix + "/bin/clangd";
            String flags = s.replaceFirst("^clangd\\s*", "").trim();
            return "if [ -n \"$MSCODE_LINKER\" ] && [ -f \"" + clangd + "\" ]; then "
                 + "\"$MSCODE_LINKER\" \"" + clangd + "\" " + flags + "; "
                 + "else "
                 + "clangd " + flags + "; "
                 + "fi";
        }

        // 7) Eclipse JDT LS — wrapper at $PREFIX/bin/jdtls-mscode (dot-sourced so _mscode_proot stays in scope)
        if (s.contains("jdtls-mscode") || s.contains("jdtls")) {
            String wrap = prefix + "/bin/jdtls-mscode";
            return "export PREFIX=\"" + prefix + "\"; "
                 + "for _jh in \"" + prefix + "/lib/jvm/java-17-openjdk\" \"" + prefix + "/lib/jvm/java-21-openjdk\" \"" + prefix + "/opt/openjdk\" \"" + prefix + "/lib/jvm/\"*; do "
                 + "  if [ -d \"$_jh\" ] && [ -f \"$_jh/bin/java\" ]; then "
                 + "    export JAVA_HOME=\"$_jh\"; "
                 + "    [ -d \"$_jh/lib\" ] && export LD_LIBRARY_PATH=\"$_jh/lib:$LD_LIBRARY_PATH\"; "
                 + "    [ -d \"$_jh/lib/jli\" ] && export LD_LIBRARY_PATH=\"$_jh/lib/jli:$LD_LIBRARY_PATH\"; "
                 + "    [ -d \"$_jh/lib/server\" ] && export LD_LIBRARY_PATH=\"$_jh/lib/server:$LD_LIBRARY_PATH\"; "
                 + "    break; "
                 + "  fi; "
                 + "done; "
                 + "if [ -z \"$MSCODE_LINKER\" ]; then "
                 + "  MSCODE_LINKER=/system/bin/linker64; "
                 + "  [ -x \"$MSCODE_LINKER\" ] || MSCODE_LINKER=/system/bin/linker; "
                 + "  export MSCODE_LINKER; "
                 + "fi; "
                 + "if [ -f \"" + wrap + "\" ]; then "
                 + "  . \"" + wrap + "\"; "
                 + "else "
                 + "  echo \"[LSP] jdtls-mscode missing at " + wrap + " — open a .java file to trigger install\" >&2; "
                 + "  exit 1; "
                 + "fi";
        }

        // 8) Intelephense (PHP LSP via node module under $PREFIX, $HOME/.local, or npm root -g)
        if (s.startsWith("intelephense") || s.contains("intelephense")) {
            String jsPrefix = prefix + "/lib/node_modules/intelephense/lib/intelephense.js";
            String nodeBin = prefix + "/bin/node";
            return "JS=\"\"; "
                 + "for c in "
                 + "  \"" + jsPrefix + "\" "
                 + "  \"$PREFIX/lib/node_modules/intelephense/lib/intelephense.js\" "
                 + "  \"$HOME/.local/lib/node_modules/intelephense/lib/intelephense.js\" "
                 + "  \"$(npm root -g 2>/dev/null)/intelephense/lib/intelephense.js\"; do "
                 + "  [ -n \"$c\" ] && [ -f \"$c\" ] && JS=\"$c\" && break; "
                 + "done; "
                 + "if [ -z \"$JS\" ]; then "
                 + "  echo \"[LSP] intelephense.js missing — run php.installServer\" >&2; exit 1; "
                 + "fi; "
                 + "NODE_BIN=\"" + nodeBin + "\"; "
                 + "[ -f \"$NODE_BIN\" ] || NODE_BIN=\"$(command -v node 2>/dev/null || true)\"; "
                 + "if [ -z \"$NODE_BIN\" ]; then echo \"[LSP] node missing\" >&2; exit 1; fi; "
                 + "if [ -z \"$MSCODE_LINKER\" ]; then "
                 + "  MSCODE_LINKER=/system/bin/linker64; "
                 + "  [ -x \"$MSCODE_LINKER\" ] || MSCODE_LINKER=/system/bin/linker; "
                 + "  export MSCODE_LINKER; "
                 + "fi; "
                 + "if [ -x \"$MSCODE_LINKER\" ] && [ -f \"$NODE_BIN\" ]; then "
                 + "  export MSCODE_NODE_BIN=\"$NODE_BIN\"; "
                 + "  exec \"$MSCODE_LINKER\" \"$NODE_BIN\" \"$JS\" --stdio; "
                 + "else "
                 + "  node \"$JS\" --stdio; "
                 + "fi";
        }

        // 9) Phpactor (PHP LSP phar under $HOME/.local/bin/phpactor.phar via Termux php + linker)
        if (s.contains("phpactor.phar")) {
            String phpBin = prefix + "/bin/php";
            return "PHAR=\"$HOME/.local/bin/phpactor.phar\"; "
                 + "if [ ! -f \"$PHAR\" ]; then "
                 + "  echo \"[LSP] phpactor.phar missing at $PHAR\" >&2; exit 1; "
                 + "fi; "
                 + "PHP_BIN=\"" + phpBin + "\"; "
                 + "[ -f \"$PHP_BIN\" ] || PHP_BIN=\"$(command -v php 2>/dev/null || true)\"; "
                 + "if [ -z \"$PHP_BIN\" ]; then echo \"[LSP] php binary missing\" >&2; exit 1; fi; "
                 + "if [ -z \"$MSCODE_LINKER\" ]; then "
                 + "  MSCODE_LINKER=/system/bin/linker64; "
                 + "  [ -x \"$MSCODE_LINKER\" ] || MSCODE_LINKER=/system/bin/linker; "
                 + "  export MSCODE_LINKER; "
                 + "fi; "
                 + "if [ -x \"$MSCODE_LINKER\" ] && [ -f \"$PHP_BIN\" ]; then "
                 + "  exec \"$MSCODE_LINKER\" \"$PHP_BIN\" \"$PHAR\" language-server; "
                 + "else "
                 + "  php \"$PHAR\" language-server; "
                 + "fi";
        }

        // 10) bash-language-server (npm global CLI with #!/usr/bin/env node — ENOENT on Android /system/bin/sh)
        if (s.startsWith("bash-language-server") || s.contains("bash-language-server")) {
            String flags = s.replaceFirst("^.*\\bbash-language-server\\b\\s*", "").trim();
            if (flags.isEmpty()) flags = "start";
            String cliPrefix = prefix + "/lib/node_modules/bash-language-server/out/cli.js";
            String binPrefix = prefix + "/bin/bash-language-server";
            String nodeBin = prefix + "/bin/node";
            return "CLI=\"\"; "
                 + "for c in "
                 + "  \"" + cliPrefix + "\" "
                 + "  \"$PREFIX/lib/node_modules/bash-language-server/out/cli.js\" "
                 + "  \"$(npm root -g 2>/dev/null)/bash-language-server/out/cli.js\" "
                 + "  \"" + binPrefix + "\"; do "
                 + "  [ -n \"$c\" ] && [ -f \"$c\" ] && CLI=\"$c\" && break; "
                 + "done; "
                 + "if [ -z \"$CLI\" ]; then "
                 + "  echo \"[LSP] bash-language-server missing — run: npm install -g bash-language-server\" >&2; exit 1; "
                 + "fi; "
                 + "NODE_BIN=\"" + nodeBin + "\"; "
                 + "[ -f \"$NODE_BIN\" ] || NODE_BIN=\"$(command -v node 2>/dev/null || true)\"; "
                 + "if [ -z \"$NODE_BIN\" ]; then echo \"[LSP] node binary missing\" >&2; exit 1; fi; "
                 + "if [ -z \"$MSCODE_LINKER\" ]; then "
                 + "  MSCODE_LINKER=/system/bin/linker64; "
                 + "  [ -x \"$MSCODE_LINKER\" ] || MSCODE_LINKER=/system/bin/linker; "
                 + "  export MSCODE_LINKER; "
                 + "fi; "
                 + "if [ -x \"$MSCODE_LINKER\" ] && [ -f \"$NODE_BIN\" ]; then "
                 + "  export MSCODE_NODE_BIN=\"$NODE_BIN\"; "
                 + "  exec \"$MSCODE_LINKER\" \"$NODE_BIN\" \"$CLI\" " + flags + "; "
                 + "else "
                 + "  node \"$CLI\" " + flags + "; "
                 + "fi";
        }

        // 11) Dart language server — bypass dartdev (which reads /proc/self/exe -> /system/bin/linker64
        //     and crashes listing /bin/) by launching analysis_server AOT/JIT snapshot directly with --sdk,
        //     or falling back to _mscode_proot so /proc/self/exe resolves to $PREFIX/lib/dart-sdk/bin/dart.
        if (s.startsWith("dart ") || s.equals("dart") || s.contains("dart language-server")
                || (s.contains("language-server") && (s.contains("dart") || s.contains("DART_BIN")))) {
            String dartSdk = prefix + "/lib/dart-sdk";
            String dartSdkBin = dartSdk + "/bin/dart";
            String aotBin = dartSdk + "/bin/dartaotruntime";
            String aotSnap = dartSdk + "/bin/snapshots/analysis_server_aot.dart.snapshot";
            String jitSnap = dartSdk + "/bin/snapshots/analysis_server.dart.snapshot";
            return "if [ -z \"$MSCODE_LINKER\" ]; then "
                 + "  MSCODE_LINKER=/system/bin/linker64; "
                 + "  [ -x \"$MSCODE_LINKER\" ] || MSCODE_LINKER=/system/bin/linker; "
                 + "  export MSCODE_LINKER; "
                 + "fi; "
                 + "if [ -f \"" + aotBin + "\" ] && [ -f \"" + aotSnap + "\" ] && [ -x \"$MSCODE_LINKER\" ]; then "
                 + "  exec \"$MSCODE_LINKER\" \"" + aotBin + "\" \"" + aotSnap + "\" --lsp --sdk=\"" + dartSdk + "\"; "
                 + "elif [ -f \"" + dartSdkBin + "\" ] && [ -f \"" + jitSnap + "\" ] && [ -x \"$MSCODE_LINKER\" ]; then "
                 + "  exec \"$MSCODE_LINKER\" \"" + dartSdkBin + "\" \"" + jitSnap + "\" --lsp --sdk=\"" + dartSdk + "\"; "
                 + "elif [ -f \"" + dartSdkBin + "\" ]; then "
                 + "  if [ -n \"$MSCODE_PROOT\" ] && [ -f \"$MSCODE_PROOT\" ]; then "
                 + "    _mscode_proot \"" + dartSdkBin + "\" language-server --lsp; "
                 + "  else "
                 + "    elf \"" + dartSdkBin + "\" language-server --lsp; "
                 + "  fi; "
                 + "else "
                 + "  echo \"[LSP] dart binary missing — run: pkg install dart\" >&2; exit 1; "
                 + "fi";
        }

        // 12) rust-analyzer — real ELF under $PREFIX/bin; must run via linker (targetSdk > 28)
        //     with libtermux-exec.so + TERMUX_APP__DATA_DIR so rustc/cargo child spawns succeed.
        if (s.startsWith("rust-analyzer") || s.matches("(?s).*\\brust-analyzer\\b.*")) {
            String raBin = prefix + "/bin/rust-analyzer";
            String rustcBin = prefix + "/bin/rustc";
            String cargoBin = prefix + "/bin/cargo";
            String rustSrc = prefix + "/lib/rustlib/src/rust/library";
            String flags = s.replaceFirst("^.*\\brust-analyzer\\b\\s*", "").trim();
            return "if [ -z \"$MSCODE_LINKER\" ]; then "
                 + "  MSCODE_LINKER=/system/bin/linker64; "
                 + "  [ -x \"$MSCODE_LINKER\" ] || MSCODE_LINKER=/system/bin/linker; "
                 + "  export MSCODE_LINKER; "
                 + "fi; "
                 + "export TERMUX__PREFIX=\"" + prefix + "\"; "
                 + "_ra_rf=\"${TERMUX__PREFIX%/usr}\"; "
                 + "_ra_dd=\"${_ra_rf%/files}\"; "
                 + "_ra_pkg=\"${_ra_dd##*/}\"; "
                 + "export TERMUX__ROOTFS=\"$_ra_rf\"; "
                 + "export TERMUX_APP__DATA_DIR=\"$_ra_dd\"; "
                 + "[ -n \"$_ra_pkg\" ] && export TERMUX_APP__LEGACY_DATA_DIR=\"/data/data/$_ra_pkg\"; "
                 + "export TERMUX_EXEC__SYSTEM_LINKER_EXEC__MODE=enable; "
                 + "export RUSTC_SYSROOT=\"" + prefix + "\"; "
                 + "[ -d \"" + rustSrc + "\" ] && export RUST_SRC_PATH=\"" + rustSrc + "\"; "
                 + "[ -f \"" + rustcBin + "\" ] && export RUSTC=\"" + rustcBin + "\"; "
                 + "[ -f \"" + cargoBin + "\" ] && export CARGO=\"" + cargoBin + "\"; "
                 + "case \":${LD_PRELOAD:-}:\" in "
                 + "  *libtermux-exec.so*) ;; "
                 + "  *) "
                 + "    _ra_te=\"\"; _ra_oifs=\"$IFS\"; IFS=\":\"; "
                 + "    for _d in $LD_LIBRARY_PATH; do "
                 + "      [ -f \"$_d/libtermux-exec.so\" ] && _ra_te=\"$_d/libtermux-exec.so\" && break; "
                 + "    done; IFS=\"$_ra_oifs\"; "
                 + "    [ -n \"$_ra_te\" ] && export LD_PRELOAD=\"$_ra_te${LD_PRELOAD:+:$LD_PRELOAD}\"; "
                 + "    ;; "
                 + "esac; "
                 + "if [ -x \"$MSCODE_LINKER\" ] && [ -f \"" + raBin + "\" ]; then "
                 + "  exec \"$MSCODE_LINKER\" \"" + raBin + "\" " + flags + "; "
                 + "else "
                 + "  elf \"" + raBin + "\" " + flags + "; "
                 + "fi";
        }

        // 13) Kotlin Language Server — wrapper at $PREFIX/bin/kotlin-ls-mscode (dot-sourced so
        //     _mscode_proot + JAVA_HOME + ANDROID_HOME stay in scope, identical to jdtls-mscode).
        if (s.contains("kotlin-ls-mscode") || s.contains("kotlin-language-server")) {
            String wrap = prefix + "/bin/kotlin-ls-mscode";
            String klsBin = prefix + "/share/kotlin-ls/server/bin/kotlin-language-server";
            String klsDir = prefix + "/share/kotlin-ls";
            return "export PREFIX=\"" + prefix + "\"; "
                 + "export ANDROID_HOME=\"${ANDROID_HOME:-" + prefix + "/share/android-sdk}\"; "
                 + "export ANDROID_SDK_ROOT=\"${ANDROID_SDK_ROOT:-$ANDROID_HOME}\"; "
                 + "export GRADLE_USER_HOME=\"${GRADLE_USER_HOME:-$HOME/.gradle}\"; "
                 + "for _jh in \"" + prefix + "/lib/jvm/java-17-openjdk\" \"" + prefix + "/lib/jvm/java-21-openjdk\" \"" + prefix + "/opt/openjdk\" \"" + prefix + "/lib/jvm/\"*; do "
                 + "  if [ -d \"$_jh\" ] && [ -f \"$_jh/bin/java\" ]; then "
                 + "    export JAVA_HOME=\"$_jh\"; "
                 + "    [ -d \"$_jh/lib\" ] && export LD_LIBRARY_PATH=\"$_jh/lib:$LD_LIBRARY_PATH\"; "
                 + "    [ -d \"$_jh/lib/jli\" ] && export LD_LIBRARY_PATH=\"$_jh/lib/jli:$LD_LIBRARY_PATH\"; "
                 + "    [ -d \"$_jh/lib/server\" ] && export LD_LIBRARY_PATH=\"$_jh/lib/server:$LD_LIBRARY_PATH\"; "
                 + "    break; "
                 + "  fi; "
                 + "done; "
                 + "_KLIB=\"" + klsDir + "/server/lib\"; [ -d \"$_KLIB\" ] || _KLIB=\"" + klsDir + "/lib\"; "
                 + "_KHOME=\"" + klsDir + "/stdlib-home\"; "
                 + "if [ -d \"$_KLIB\" ]; then "
                 + "  if [ ! -f \"$_KHOME/lib/kotlin-stdlib.jar\" ] || [ ! -f \"$_KHOME/bin/kotlinc\" ]; then "
                 + "    mkdir -p \"$_KHOME/bin\" \"$_KHOME/lib\" 2>/dev/null || true; "
                 + "    printf '#!/bin/sh\\nexit 0\\n' > \"$_KHOME/bin/kotlinc\" 2>/dev/null || true; "
                 + "    chmod 755 \"$_KHOME/bin/kotlinc\" 2>/dev/null || true; "
                 + "    for _j in \"$_KLIB\"/kotlin-stdlib-[0-9]*.jar \"$_KLIB\"/kotlin-stdlib.jar \"" + prefix + "/opt/kotlin/lib/kotlin-stdlib.jar\"; do "
                 + "      [ -f \"$_j\" ] && { ln -sf \"$_j\" \"$_KHOME/lib/kotlin-stdlib.jar\" 2>/dev/null || cp \"$_j\" \"$_KHOME/lib/kotlin-stdlib.jar\" 2>/dev/null || true; break; }; "
                 + "    done; "
                 + "    for _j in \"$_KLIB\"/kotlin-stdlib-common-[0-9]*.jar \"$_KLIB\"/kotlin-stdlib-common.jar; do "
                 + "      [ -f \"$_j\" ] && { ln -sf \"$_j\" \"$_KHOME/lib/kotlin-stdlib-common.jar\" 2>/dev/null || cp \"$_j\" \"$_KHOME/lib/kotlin-stdlib-common.jar\" 2>/dev/null || true; break; }; "
                 + "    done; "
                 + "    for _j in \"$_KLIB\"/kotlin-stdlib-jdk7-[0-9]*.jar \"$_KLIB\"/kotlin-stdlib-jdk7.jar; do "
                 + "      [ -f \"$_j\" ] && { ln -sf \"$_j\" \"$_KHOME/lib/kotlin-stdlib-jdk7.jar\" 2>/dev/null || cp \"$_j\" \"$_KHOME/lib/kotlin-stdlib-jdk7.jar\" 2>/dev/null || true; break; }; "
                 + "    done; "
                 + "    for _j in \"$_KLIB\"/kotlin-stdlib-jdk8-[0-9]*.jar \"$_KLIB\"/kotlin-stdlib-jdk8.jar; do "
                 + "      [ -f \"$_j\" ] && { ln -sf \"$_j\" \"$_KHOME/lib/kotlin-stdlib-jdk8.jar\" 2>/dev/null || cp \"$_j\" \"$_KHOME/lib/kotlin-stdlib-jdk8.jar\" 2>/dev/null || true; break; }; "
                 + "    done; "
                 + "    for _j in \"$_KLIB\"/kotlin-reflect-[0-9]*.jar \"$_KLIB\"/kotlin-reflect.jar \"" + prefix + "/opt/kotlin/lib/kotlin-reflect.jar\"; do "
                 + "      [ -f \"$_j\" ] && { ln -sf \"$_j\" \"$_KHOME/lib/kotlin-reflect.jar\" 2>/dev/null || cp \"$_j\" \"$_KHOME/lib/kotlin-reflect.jar\" 2>/dev/null || true; break; }; "
                 + "    done; "
                 + "  fi; "
                 + "  if [ -f \"$_KHOME/lib/kotlin-stdlib.jar\" ]; then "
                 + "    export KOTLIN_HOME=\"$_KHOME\"; "
                 + "    export PATH=\"$_KHOME/bin:$PATH\"; "
                 + "  fi; "
                 + "fi; "
                 + "if [ -z \"$MSCODE_LINKER\" ]; then "
                 + "  MSCODE_LINKER=/system/bin/linker64; "
                 + "  [ -x \"$MSCODE_LINKER\" ] || MSCODE_LINKER=/system/bin/linker; "
                 + "  export MSCODE_LINKER; "
                 + "fi; "
                 + "if [ -f \"" + wrap + "\" ]; then "
                 + "  . \"" + wrap + "\"; "
                 + "elif [ -f \"" + klsBin + "\" ]; then "
                 + "  if command -v _mscode_proot >/dev/null 2>&1 && [ -n \"$MSCODE_PROOT\" ] && [ -f \"$MSCODE_PROOT\" ]; then "
                 + "    _mscode_proot /system/bin/sh \"" + klsBin + "\"; "
                 + "  else "
                 + "    /system/bin/sh \"" + klsBin + "\"; "
                 + "  fi; "
                 + "else "
                 + "  echo \"[LSP] kotlin-language-server missing at " + wrap + " — open a .kt file in terminal mode to install\" >&2; "
                 + "  exit 1; "
                 + "fi";
        }

        // 13b) Standalone or `cd '...' && exec 'node' ...` invocations (e.g. DAP adapters):
        //      in mksh, `exec 'node'` bypasses shell functions and fails with EACCES if libtermux-exec
        //      cannot intercept writable $PREFIX/bin/node on targetSdk > 28; route via $MSCODE_LINKER.
        if (!s.isEmpty() && !s.contains("MSCODE_LINKER") && !s.contains("elf ")
                && !s.contains(";") && !s.contains("|") && !s.contains("\n")) {
            java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("^((?:(?:cd|export)\\s+.+?&&\\s*)*)(?:exec\\s+)?(?:'node'|\"node\"|node)(?:\\s+(.*))?$")
                .matcher(s);
            if (m.matches()) {
                String leadingCd = m.group(1) != null ? m.group(1) : "";
                String nodeArgs = m.group(2) != null ? m.group(2).trim() : "";
                String nodeBin = prefix + "/bin/node";
                String argsSuffix = nodeArgs.isEmpty() ? "" : " " + nodeArgs;
                return leadingCd
                     + "NODE_BIN=\"" + nodeBin + "\"; "
                     + "[ -f \"$NODE_BIN\" ] || NODE_BIN=\"$(command -v node 2>/dev/null || true)\"; "
                     + "if [ -z \"$NODE_BIN\" ]; then echo \"[DAP] node binary missing — run: pkg install nodejs\" >&2; exit 127; fi; "
                     + "if [ -z \"$MSCODE_LINKER\" ]; then "
                     + "  MSCODE_LINKER=/system/bin/linker64; "
                     + "  [ -x \"$MSCODE_LINKER\" ] || MSCODE_LINKER=/system/bin/linker; "
                     + "  export MSCODE_LINKER; "
                     + "fi; "
                     + "if [ -x \"$MSCODE_LINKER\" ] && [ -f \"$NODE_BIN\" ]; then "
                     + "  export MSCODE_NODE_BIN=\"$NODE_BIN\"; "
                     + "  exec \"$MSCODE_LINKER\" \"$NODE_BIN\"" + argsSuffix + "; "
                     + "else "
                     + "  exec \"$NODE_BIN\"" + argsSuffix + "; "
                     + "fi";
            }
        }

        // 14) Generic fallback for simple `<tool> [args]` LSP commands installed in $PREFIX/bin
        //     Routes #!/usr/bin/env node, #!/usr/bin/env python, and raw ELFs through elf()/linker64.
        if (!s.isEmpty() && !s.contains(";") && !s.contains("&&") && !s.contains("|") && !s.contains("\n")) {
            String[] parts = s.split("\\s+", 2);
            String tool = parts[0];
            String rest = parts.length > 1 ? (" " + parts[1]) : "";
            if (tool.matches("[a-zA-Z0-9._+-]+")) {
                String cand = prefix + "/bin/" + tool;
                return "if [ -f \"" + cand + "\" ]; then "
                     + "  elf \"" + cand + "\"" + rest + "; "
                     + "else "
                     + "  " + s + "; "
                     + "fi";
            }
        }

        return s;
    }

    private static String buildTypeScriptLspScript(String prefix) {
        String jsMjs = prefix + "/lib/node_modules/typescript-language-server/lib/cli.mjs";
        String jsJs  = prefix + "/lib/node_modules/typescript-language-server/lib/cli.js";
        String nodeBin = prefix + "/bin/node";
        String wrapJs = "mscode_ts_fork_fix.cjs";
        return "resolve_ts() { "
             + "  TS=\"\"; "
             + "  for c in "
             + "    \"$PREFIX/lib/node_modules/typescript/lib/tsserver.js\" "
             + "    \"$PREFIX/node_modules/typescript/lib/tsserver.js\" "
             + "    \"$(npm root -g 2>/dev/null)/typescript/lib/tsserver.js\"; do "
             + "    [ -f \"$c\" ] && TS=\"$c\" && break; "
             + "  done; "
             + "  if [ -z \"$TS\" ]; then "
             + "    TS=\"$(find \"$PREFIX\" -path '*/typescript/lib/tsserver.js' 2>/dev/null | head -1)\"; "
             + "  fi; "
             + "}; "
             + "resolve_ts; "
             + "echo \"[LSP] resolved tsserver=$TS exists=$([ -n \"$TS\" ] && [ -f \"$TS\" ] && echo yes || echo no)\" >&2; "
             + "if [ -z \"$TS\" ] || [ ! -f \"$TS\" ]; then "
             + "  echo \"[LSP] installing typescript@5.8.3 + typescript-language-server@4.3.3\" >&2; "
             + "  npm uninstall -g --prefix \"$PREFIX\" typescript 2>/dev/null; "
             + "  npm install -g --prefix \"$PREFIX\" "
             + "    typescript@5.8.3 "
             + "    typescript-language-server@4.3.3 >&2; "
             + "  resolve_ts; "
             + "fi; "
             + "if [ -z \"$TS\" ] || [ ! -f \"$TS\" ]; then "
             + "  echo \"[LSP] STILL no tsserver.js\" >&2; exit 1; "
             + "fi; "
             + "unset -f node 2>/dev/null; "
             + "NODE_BIN=\"" + nodeBin + "\"; "
             + "if [ ! -f \"$NODE_BIN\" ]; then echo \"[LSP] node missing $NODE_BIN\" >&2; exit 1; fi; "
             + "if [ -z \"$MSCODE_LINKER\" ]; then "
             + "  MSCODE_LINKER=/system/bin/linker64; "
             + "  [ -x \"$MSCODE_LINKER\" ] || MSCODE_LINKER=/system/bin/linker; "
             + "  export MSCODE_LINKER; "
             + "fi; "
             + "TEXEC=\"\"; OLDIFS=\"$IFS\"; IFS=\":\"; "
             + "for _d in $LD_LIBRARY_PATH; do "
             + "  [ -f \"$_d/libtermux-exec.so\" ] && TEXEC=\"$_d/libtermux-exec.so\" && break; "
             + "done; IFS=\"$OLDIFS\"; "
             + "if [ -n \"$TEXEC\" ]; then "
             + "  export LD_PRELOAD=\"$TEXEC${LD_PRELOAD:+:$LD_PRELOAD}\"; "
             + "  echo \"[LSP] LD_PRELOAD=$LD_PRELOAD\" >&2; "
             + "else "
             + "  echo \"[LSP] WARN: libtermux-exec.so not found\" >&2; "
             + "fi; "
             + "WRAP=\"$TMPDIR/" + wrapJs + "\"; "
             + "cat > \"$WRAP\" << 'MSCODE_FORK_EOF'\n"
             + "'use strict';\n"
             + "const cp = require('child_process');\n"
             + "const fs = require('fs');\n"
             + "const NODE_BIN = process.env.MSCODE_NODE_BIN || process.execPath;\n"
             + "const LINKER = process.env.MSCODE_LINKER || '';\n"
             + "try { Object.defineProperty(process, 'execPath', { value: NODE_BIN, configurable: true }); } catch (_) { process.execPath = NODE_BIN; }\n"
             + "function needsLinker(file) {\n"
             + "  if (!LINKER || !file) return false;\n"
             + "  if (file.indexOf('/linker') !== -1) return false;\n"
             + "  if (file.indexOf('/data/user/') !== -1 || file.indexOf('/data/data/') !== -1) return true;\n"
             + "  try { fs.accessSync(file, fs.constants.X_OK); return false; } catch (_) { return true; }\n"
             + "}\n"
             + "function wrapArgs(file, args) {\n"
             + "  args = args ? Array.from(args) : [];\n"
             + "  if (!needsLinker(file)) return { cmd: file, args: args };\n"
             + "  return { cmd: LINKER, args: [file].concat(args) };\n"
             + "}\n"
             + "const _spawn = cp.spawn;\n"
             + "const _spawnSync = cp.spawnSync;\n"
             + "const _fork = cp.fork;\n"
             + "cp.spawn = function(file, args, options) {\n"
             + "  if (Array.isArray(file)) { options = args; args = file; file = process.execPath; }\n"
             + "  const w = wrapArgs(file, args);\n"
             + "  if (w.cmd !== file) console.error('[LSP-fork] spawn via linker:', w.cmd, w.args[0]);\n"
             + "  return _spawn.call(cp, w.cmd, w.args, options);\n"
             + "};\n"
             + "cp.spawnSync = function(file, args, options) {\n"
             + "  if (Array.isArray(file)) { options = args; args = file; file = process.execPath; }\n"
             + "  const w = wrapArgs(file, args);\n"
             + "  return _spawnSync.call(cp, w.cmd, w.args, options);\n"
             + "};\n"
             + "cp.fork = function(modulePath, args, options) {\n"
             + "  if (typeof args === 'object' && args !== null && !Array.isArray(args)) { options = args; args = []; }\n"
             + "  args = args ? Array.from(args) : [];\n"
             + "  options = options ? Object.assign({}, options) : {};\n"
             + "  const execPath = options.execPath || NODE_BIN;\n"
             + "  if (needsLinker(execPath)) {\n"
             + "    console.error('[LSP-fork] fork via linker:', LINKER, execPath, modulePath);\n"
             + "    const silent = options.silent;\n"
             + "    const stdio = options.stdio || (silent ? ['pipe','pipe','pipe','ipc'] : ['inherit','inherit','inherit','ipc']);\n"
             + "    const env = Object.assign({}, process.env, options.env || {});\n"
             + "    return _spawn.call(cp, LINKER, [execPath, modulePath].concat(args), Object.assign({}, options, { stdio: stdio, env: env }));\n"
             + "  }\n"
             + "  options.execPath = execPath;\n"
             + "  return _fork.call(cp, modulePath, args, options);\n"
             + "};\n"
             + "console.error('[LSP-fork] preload active NODE_BIN=' + NODE_BIN + ' LINKER=' + LINKER);\n"
             + "MSCODE_FORK_EOF\n"
             + "export MSCODE_NODE_BIN=\"$NODE_BIN\"; "
             + "export MSCODE_LINKER; "
             + "echo \"[LSP] node=$NODE_BIN linker=$MSCODE_LINKER wrap=$WRAP\" >&2; "
             + "\"$MSCODE_LINKER\" \"$NODE_BIN\" -e \"console.error('[LSP] node ok', process.version)\" >&2 "
             + "  || { echo \"[LSP] node via linker failed\" >&2; exit 1; }; "
             + "CLI=\"" + jsMjs + "\"; "
             + "[ -f \"$CLI\" ] || CLI=\"" + jsJs + "\"; "
             + "if [ ! -f \"$CLI\" ]; then CLI=\"$(npm root -g 2>/dev/null)/typescript-language-server/lib/cli.mjs\"; fi; "
             + "echo \"[LSP] starting TLS $CLI\" >&2; "
             + "exec \"$MSCODE_LINKER\" \"$NODE_BIN\" --require \"$WRAP\" \"$CLI\" --stdio";
    }

    private static String buildHtmlLspScript(String prefix) {
        String js = prefix + "/lib/node_modules/vscode-langservers-extracted/lib/html-language-server/node/htmlServerMain.js";
        String nodeBin = prefix + "/bin/node";
        return "echo \"[LSP] html rewrite start\" >&2; "
             + "JS=\"" + js + "\"; "
             + "PKG=\"$PREFIX/lib/node_modules/vscode-langservers-extracted\"; "
             + "CORE_OK=0; "
             + "if [ -f \"$PKG/node_modules/core-js/internals/to-string-tag-support.js\" ] "
             + "   || [ -f \"$PREFIX/lib/node_modules/core-js/internals/to-string-tag-support.js\" ]; then "
             + "  CORE_OK=1; "
             + "fi; "
             + "if [ ! -f \"$JS\" ] || [ \"$CORE_OK\" = \"0\" ]; then "
             + "  echo \"[LSP] repairing vscode-langservers-extracted (--ignore-scripts)…\" >&2; "
             + "  npm uninstall -g --prefix \"$PREFIX\" vscode-langservers-extracted 2>/dev/null; "
             + "  rm -rf \"$PKG\" 2>/dev/null; "
             + "  npm install -g --prefix \"$PREFIX\" --ignore-scripts vscode-langservers-extracted >&2; "
             + "  if [ -d \"$PKG\" ]; then "
             + "    (cd \"$PKG\" && npm install --omit=dev --ignore-scripts) >&2 || true; "
             + "    (cd \"$PKG\" && npm install core-js@3 --no-save --ignore-scripts) >&2 || true; "
             + "  fi; "
             + "  JS=\"" + js + "\"; "
             + "  if [ ! -f \"$JS\" ]; then "
             + "    JS=\"$(find \"$PKG\" -name htmlServerMain.js 2>/dev/null | head -1)\"; "
             + "  fi; "
             + "fi; "
             + "if [ -z \"$JS\" ] || [ ! -f \"$JS\" ]; then "
             + "  echo \"[LSP] htmlServerMain.js missing after install\" >&2; "
             + "  ls -la \"$PKG\" 2>&1 | head -20 >&2; "
             + "  exit 1; "
             + "fi; "
             + "NODE_BIN=\"" + nodeBin + "\"; "
             + "if [ ! -f \"$NODE_BIN\" ]; then "
             + "  NODE_BIN=\"$(command -v node 2>/dev/null || true)\"; "
             + "fi; "
             + "if [ -z \"$NODE_BIN\" ] || [ ! -f \"$NODE_BIN\" ]; then "
             + "  echo \"[LSP] node binary missing\" >&2; exit 1; "
             + "fi; "
             + "if [ -z \"$MSCODE_LINKER\" ]; then "
             + "  MSCODE_LINKER=/system/bin/linker64; "
             + "  [ -x \"$MSCODE_LINKER\" ] || MSCODE_LINKER=/system/bin/linker; "
             + "  export MSCODE_LINKER; "
             + "fi; "
             + "echo \"[LSP] html JS=$JS\" >&2; "
             + "echo \"[LSP] html NODE=$NODE_BIN LINKER=$MSCODE_LINKER\" >&2; "
             + "\"$MSCODE_LINKER\" \"$NODE_BIN\" -e \"console.error('[LSP] node ok', process.version)\" >&2 "
             + "  || { echo \"[LSP] node via linker failed\" >&2; exit 1; }; "
             + "PKG_ROOT=\"$(dirname \"$(dirname \"$(dirname \"$JS\")\")\")\"; "
             + "echo \"[LSP] html PKG_ROOT=$PKG_ROOT\" >&2; "
             + "cd \"$PKG_ROOT\" 2>/dev/null || true; "
             + "echo \"[LSP] html spawning server…\" >&2; "
             + "exec \"$MSCODE_LINKER\" \"$NODE_BIN\" \"$JS\" --stdio";
    }

    private static String buildExtractedWebLspScript(
            String prefix, String binName, String mainRelPath, String label) {
        String bin = prefix + "/lib/node_modules/vscode-langservers-extracted/bin/" + binName;
        String js  = prefix + "/lib/node_modules/vscode-langservers-extracted/" + mainRelPath;
        return "BIN=\"" + bin + "\"; JS=\"" + js + "\"; "
             + "if [ ! -f \"$BIN\" ] && [ ! -f \"$JS\" ]; then "
             + "  echo \"[LSP] installing vscode-langservers-extracted…\" >&2; "
             + "  npm install -g --prefix \"$PREFIX\" vscode-langservers-extracted >&2; "
             + "fi; "
             + "if [ -f \"$BIN\" ]; then "
             + "  echo \"[LSP] " + label + " via bin=$BIN\" >&2; "
             + "  node \"$BIN\" --stdio; "
             + "elif [ -f \"$JS\" ]; then "
             + "  echo \"[LSP] " + label + " via js=$JS\" >&2; "
             + "  node \"$JS\" --stdio; "
             + "else "
             + "  echo \"[LSP] " + label + " server entry missing\" >&2; exit 1; "
             + "fi";
    }
}
