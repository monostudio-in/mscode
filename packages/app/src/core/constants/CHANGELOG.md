# MS Code v3.0.0 — Release Notes

Welcome to **MS Code (Mono Studio) v3.0.0** — our first full public release, combining two years of development into a complete touch-first IDE for Android.

## Highlights

### Mono Editor
- High-performance canvas editor built for mobile touchscreens and large codebases.
- Syntax highlighting, sticky headers, code folding, bracket pair colorization, multi-cursor editing, and smart indentation.
- Diagnostics underlines, hover information, inline completions, code lens, inlay hints, and go-to-definition.
- Built-in **Diff Editor**, hybrid **Markdown Editor**, and interactive **Search Editor**.

### Language Support (LSP) & Debugging (DAP)
- Web Worker and stdio Language Server integration with live diagnostics, formatting, snippets, and symbols.
- Full Debug Adapter Protocol (DAP) debugging with breakpoints, launch configs, variables, call stacks, and debug console.

### Dual Terminal (Termis)
- Seamless switching between **Android Native** shell and **Alpine Linux (`proot`)**.
- Integrated **Terminal**, **Output**, and **Problems** panel with persistent task output logs.
- Interactive onboarding and command permission controls.

### Source Control (Git SCM)
- Full Git workflow with native and **Virtual Git** fallback for constrained mobile storage.
- Stage, unstage, discard, commit, branch, tag, stash, pull, push, and interactive **Commit Graph**.
- Built-in **Merge Conflict Editor** and side-by-side diff view.
- Easy **Git Author Identity** switcher supporting global and repository-local scopes.
- Inline loading indicators for Git actions and confirmation modal for Stage All.

### Extension Store & SDK (`@mscode/api`)
- Redesigned Extensions panel with skeleton previews, instant search, and smooth pagination.
- Liquid progress indicator inside Install / Cancel and Uninstall buttons.
- Deep-link **Install In App** support straight from the web Extension Store.
- Complete **26-module `@mscode/api` SDK** (`app`, `commands`, `keybindings`, `workspace`, `menus`, `extensions`, `authentication`, `secrets`, `env`, `l10n`, `window`, `ui`, `themes`, `languages`, `lsp`, `debug`, `tasks`, `terminalSwitch`, `termis`, `processes`, `system`, `search`, `git`, `fs`, `mediaPlayer`, `analytics`).
- Official extensions for PHP, Python, Java, Prettier, HTML/CSS + Live Server, TypeScript/JS, JSON, Dart, C/C++, SQL, LAMP Stack, and Code Runner.

### Browser, Themes & Workbench
- Integrated **Mono Browser** preview tabs for Live Server and local backend servers.
- Built-in media player with background playback controls.
- Multi-group split tabs, Command Palette, customizable keybindings, Color/File Icon/Product Icon themes, and Starter Templates.
- Multi-language workbench localization (`l10n`), Safe Mode recovery, **About** modal, automatic **Release Notes**, and **Third-Party Notices**.

---

**Developer:** monostudio_in  
**Links:** [Website](https://monostudio-code.vercel.app) · [Telegram](https://t.me/monostudio_in) · [GitHub](https://github.com/monostudio-in)
