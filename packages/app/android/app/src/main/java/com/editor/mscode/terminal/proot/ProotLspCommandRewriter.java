package com.editor.mscode.terminal.proot;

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
        return s;
    }
}
