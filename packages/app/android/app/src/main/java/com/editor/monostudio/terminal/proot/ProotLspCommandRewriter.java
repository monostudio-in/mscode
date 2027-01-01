package com.editor.monostudio.terminal.proot;

/**
 * Rewrites Language Server CLI invocations for Alpine Linux (proot) execution.
 * Kept strictly separated from Native Termux LSP logic.
 */
public final class ProotLspCommandRewriter {

    private ProotLspCommandRewriter() {}

    public static String rewrite(String shellCommand) {
        if (shellCommand == null) return "";
        String s = shellCommand.trim();
        if (s.startsWith("pyright-langserver") || s.contains("pyright-langserver")) {
            return "if command -v pyright-langserver >/dev/null 2>&1; then "
                 + "  exec pyright-langserver --stdio; "
                 + "elif [ -f /usr/lib/node_modules/pyright/dist/pyright-langserver.js ]; then "
                 + "  exec node /usr/lib/node_modules/pyright/dist/pyright-langserver.js --stdio; "
                 + "elif [ -f /usr/local/lib/node_modules/pyright/dist/pyright-langserver.js ]; then "
                 + "  exec node /usr/local/lib/node_modules/pyright/dist/pyright-langserver.js --stdio; "
                 + "else "
                 + "  echo '[LSP] pyright-langserver not found in Alpine' >&2; exit 127; "
                 + "fi";
        }
        if (s.startsWith("intelephense") || s.contains("intelephense")) {
            return "if command -v intelephense >/dev/null 2>&1; then "
                 + "  exec intelephense --stdio; "
                 + "elif [ -f /usr/local/lib/node_modules/intelephense/lib/intelephense.js ]; then "
                 + "  exec node /usr/local/lib/node_modules/intelephense/lib/intelephense.js --stdio; "
                 + "elif [ -f /usr/lib/node_modules/intelephense/lib/intelephense.js ]; then "
                 + "  exec node /usr/lib/node_modules/intelephense/lib/intelephense.js --stdio; "
                 + "elif [ -n \"$HOME\" ] && [ -f \"$HOME/.local/lib/node_modules/intelephense/lib/intelephense.js\" ]; then "
                 + "  exec node \"$HOME/.local/lib/node_modules/intelephense/lib/intelephense.js\" --stdio; "
                 + "else "
                 + "  JS=\"$(npm root -g 2>/dev/null)/intelephense/lib/intelephense.js\"; "
                 + "  if [ -n \"$JS\" ] && [ -f \"$JS\" ]; then "
                 + "    exec node \"$JS\" --stdio; "
                 + "  fi; "
                 + "  echo '[LSP] intelephense not found in Alpine' >&2; exit 127; "
                 + "fi";
        }
        if (isClangdCommand(s)) {
            String args = extractTrailingArgs(s);
            String suffix = args.isEmpty() ? "" : " " + args;
            return "if command -v clangd >/dev/null 2>&1; then "
                 + "  exec clangd" + suffix + "; "
                 + "elif [ -x /usr/bin/clangd ]; then "
                 + "  exec /usr/bin/clangd" + suffix + "; "
                 + "else "
                 + "  echo '[LSP] clangd not found in Alpine (install clang-extra-tools)' >&2; exit 127; "
                 + "fi";
        }
        return s;
    }

    private static boolean isClangdCommand(String cmd) {
        String first = extractFirstToken(cmd);
        return "clangd".equals(first) || first.endsWith("/clangd");
    }

    private static String extractFirstToken(String cmd) {
        if (cmd.isEmpty()) return "";
        int i = 0;
        char firstChar = cmd.charAt(0);
        if (firstChar == '"' || firstChar == '\'') {
            int close = cmd.indexOf(firstChar, 1);
            return close > 1 ? cmd.substring(1, close) : cmd.substring(1);
        }
        while (i < cmd.length() && !Character.isWhitespace(cmd.charAt(i))) i++;
        return cmd.substring(0, i);
    }

    private static String extractTrailingArgs(String cmd) {
        if (cmd.isEmpty()) return "";
        int i = 0;
        char firstChar = cmd.charAt(0);
        if (firstChar == '"' || firstChar == '\'') {
            int close = cmd.indexOf(firstChar, 1);
            if (close < 0) return "";
            i = close + 1;
        } else {
            while (i < cmd.length() && !Character.isWhitespace(cmd.charAt(i))) i++;
        }
        return cmd.substring(i).trim();
    }
}
