package com.editor.monostudio.terminal.initenv;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/**
 * Writes `$PREFIX/etc/mscode_node_preload.cjs`, loaded automatically via `NODE_OPTIONS`
 * for every native Node.js invocation (`node`, `npm`, `npx`, LSP servers, user scripts).
 *
 * Solves three fundamental Android `targetSdk > 28` + Termux-package incompatibilities:
 *  1. Termux's Node.js binary defaults `child_process` shell to `/data/data/com.termux/files/usr/bin/sh`
 *     (ENOENT under `com.editor.monostudio`) -> redirects to `/system/bin/sh` and rewrites
 *     `/data/data/com.termux/files/usr` prefixes to `$PREFIX`.
 *  2. Launching Node via `/system/bin/linker64 "$PREFIX/bin/node"` makes `process.execPath`
 *     point to `linker64`, and direct `execve()` of binaries under `/data/user/` is blocked
 *     by SELinux W^X -> restores `process.execPath` to `$PREFIX/bin/node` and transparently
 *     routes child `spawn`/`spawnSync`/`execFile`/`fork` of app-data binaries via `$MSCODE_LINKER`.
 *  3. Android shared storage (`/storage/*`, `/sdcard/*`, `/mnt/*`) is mounted `noexec` and outside
 *     Bionic linker's `(default)` namespace -> intercepts `process.dlopen` and shared-storage ELF
 *     execs, stages them (plus sibling `.so*` libs) read-only (`0555`) under app-private cache,
 *     and loads/executes the staged copy.
 */
public final class NodePreloadWriter {

    public static final String REL_PATH = "etc/mscode_node_preload.cjs";

    private NodePreloadWriter() {}

    public static void write(String prefixPath) {
        if (prefixPath == null || prefixPath.isEmpty()) return;
        File outFile = new File(prefixPath, REL_PATH);
        File parent = outFile.getParentFile();
        if (parent != null && !parent.exists()) {
            //noinspection ResultOfMethodCallIgnored
            parent.mkdirs();
        }

        String script =
            "'use strict';\n" +
            "if (global.__MSCODE_NODE_PRELOAD_INSTALLED) return;\n" +
            "global.__MSCODE_NODE_PRELOAD_INSTALLED = true;\n" +
            "const cp = require('child_process');\n" +
            "const fs = require('fs');\n" +
            "const path = require('path');\n" +
            "const TERMUX_PREFIX = '/data/data/com.termux/files/usr';\n" +
            "const PREFIX = process.env.PREFIX || '" + jsEscape(prefixPath) + "';\n" +
            "const NODE_BIN = process.env.MSCODE_NODE_BIN || (PREFIX + '/bin/node');\n" +
            "const LINKER = process.env.MSCODE_LINKER || (fs.existsSync('/system/bin/linker64') ? '/system/bin/linker64' : '/system/bin/linker');\n" +
            "const SYS_SH = '/system/bin/sh';\n" +
            "const SHARED_RE = /^\\/(?:storage|sdcard|mnt\\/(?:user|runtime|media_rw|expand))\\//;\n" +
            "const DLOPEN_BLOCK_RE = /is not accessible for the namespace|permission denied|EACCES|noexec|failed to map segment/i;\n" +
            "const SO_RE = /\\.so(\\.\\d+)*$/i;\n" +
            "if (NODE_BIN && fs.existsSync(NODE_BIN) && process.execPath && process.execPath.indexOf('/linker') !== -1) {\n" +
            "  try { Object.defineProperty(process, 'execPath', { value: NODE_BIN, configurable: true, writable: true }); } catch (_) { try { process.execPath = NODE_BIN; } catch (__) {} }\n" +
            "}\n" +
            "function rewritePath(p) {\n" +
            "  if (typeof p !== 'string' || !p) return p;\n" +
            "  if (p === TERMUX_PREFIX + '/bin/sh' || p === '/bin/sh' || p === '/usr/bin/sh' || p === PREFIX + '/bin/sh') return SYS_SH;\n" +
            "  if (p.startsWith(TERMUX_PREFIX)) return PREFIX + p.slice(TERMUX_PREFIX.length);\n" +
            "  return p;\n" +
            "}\n" +
            "function isAppDataBinary(p) {\n" +
            "  if (typeof p !== 'string' || !p || !LINKER) return false;\n" +
            "  if (p.indexOf('/linker') !== -1 || p.startsWith('/system/')) return false;\n" +
            "  return p.indexOf('/data/user/') !== -1 || p.indexOf('/data/data/') !== -1;\n" +
            "}\n" +
            "function isSharedStorage(p) {\n" +
            "  return typeof p === 'string' && SHARED_RE.test(p);\n" +
            "}\n" +
            "function matchNodeDataPrefix(p) {\n" +
            "  if (typeof p !== 'string' || !p) return p;\n" +
            "  if (NODE_BIN && NODE_BIN.startsWith('/data/data/') && p.startsWith('/data/user/')) {\n" +
            "    return p.replace(/^\\/data\\/user\\/\\d+\\//, '/data/data/');\n" +
            "  }\n" +
            "  return p;\n" +
            "}\n" +
            "function getAddonStageRoot() {\n" +
            "  const override = process.env.MSCODE_NATIVE_ADDON_DIR;\n" +
            "  if (override) return matchNodeDataPrefix(path.resolve(override));\n" +
            "  if (PREFIX && !isSharedStorage(PREFIX)) {\n" +
            "    return matchNodeDataPrefix(path.join(PREFIX, 'tmp', 'mscode-native-addons'));\n" +
            "  }\n" +
            "  const tmp = process.env.TMPDIR;\n" +
            "  if (tmp && !isSharedStorage(tmp)) {\n" +
            "    return matchNodeDataPrefix(path.join(tmp, 'mscode-native-addons'));\n" +
            "  }\n" +
            "  return null;\n" +
            "}\n" +
            "function isElfFile(filePath) {\n" +
            "  let fd = -1;\n" +
            "  try {\n" +
            "    fd = fs.openSync(filePath, 'r');\n" +
            "    const buf = Buffer.alloc(4);\n" +
            "    const n = fs.readSync(fd, buf, 0, 4, 0);\n" +
            "    return n >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46;\n" +
            "  } catch (_) {\n" +
            "    return false;\n" +
            "  } finally {\n" +
            "    if (fd >= 0) { try { fs.closeSync(fd); } catch (_) {} }\n" +
            "  }\n" +
            "}\n" +
            "function copyFileReadOnly(src, dst) {\n" +
            "  const tmp = dst + '.tmp.' + process.pid + '.' + Date.now() + '.' + Math.floor(Math.random() * 1000000);\n" +
            "  fs.copyFileSync(src, tmp);\n" +
            "  try { fs.chmodSync(tmp, 0o555); } catch (_) {}\n" +
            "  try {\n" +
            "    fs.renameSync(tmp, dst);\n" +
            "  } catch (err) {\n" +
            "    try { fs.chmodSync(dst, 0o755); } catch (_) {}\n" +
            "    try { fs.unlinkSync(dst); } catch (_) {}\n" +
            "    try {\n" +
            "      fs.renameSync(tmp, dst);\n" +
            "    } catch (err2) {\n" +
            "      try { fs.unlinkSync(tmp); } catch (_) {}\n" +
            "      throw err2;\n" +
            "    }\n" +
            "  }\n" +
            "  try { fs.chmodSync(dst, 0o555); } catch (_) {}\n" +
            "}\n" +
            "function stageFileWithMeta(src, dst) {\n" +
            "  const st = fs.statSync(src);\n" +
            "  if (!st.isFile()) return false;\n" +
            "  const meta = st.size + ':' + Math.floor(st.mtimeMs) + ':' + st.ino;\n" +
            "  const metaPath = dst + '.meta';\n" +
            "  let prev = '';\n" +
            "  try { prev = fs.readFileSync(metaPath, 'utf8'); } catch (_) {}\n" +
            "  if (prev === meta && fs.existsSync(dst)) return true;\n" +
            "  copyFileReadOnly(src, dst);\n" +
            "  try { fs.writeFileSync(metaPath, meta, 'utf8'); } catch (_) {}\n" +
            "  return true;\n" +
            "}\n" +
            "function stageSharedNativeAddon(srcPath) {\n" +
            "  try {\n" +
            "    const stageRoot = getAddonStageRoot();\n" +
            "    if (!stageRoot) return null;\n" +
            "    const resolved = path.resolve(srcPath);\n" +
            "    if (resolved === stageRoot || resolved.startsWith(stageRoot + path.sep)) return resolved;\n" +
            "    const st = fs.statSync(resolved);\n" +
            "    if (!st.isFile()) return null;\n" +
            "    const crypto = require('crypto');\n" +
            "    const hash = crypto.createHash('sha1').update(resolved).digest('hex').slice(0, 16);\n" +
            "    const stageDir = path.join(stageRoot, hash);\n" +
            "    fs.mkdirSync(stageDir, { recursive: true });\n" +
            "    const dst = path.join(stageDir, path.basename(resolved));\n" +
            "    stageFileWithMeta(resolved, dst);\n" +
            "    try {\n" +
            "      const srcDir = path.dirname(resolved);\n" +
            "      const entries = fs.readdirSync(srcDir);\n" +
            "      let count = 0;\n" +
            "      let totalBytes = 0;\n" +
            "      for (let i = 0; i < entries.length && count < 64 && totalBytes < 67108864; i++) {\n" +
            "        const name = entries[i];\n" +
            "        if (!SO_RE.test(name)) continue;\n" +
            "        const sibSrc = path.join(srcDir, name);\n" +
            "        if (sibSrc === resolved) continue;\n" +
            "        try {\n" +
            "          const sibSt = fs.statSync(sibSrc);\n" +
            "          if (!sibSt.isFile()) continue;\n" +
            "          if (totalBytes + sibSt.size > 67108864) continue;\n" +
            "          stageFileWithMeta(sibSrc, path.join(stageDir, name));\n" +
            "          count++;\n" +
            "          totalBytes += sibSt.size;\n" +
            "        } catch (_) {}\n" +
            "      }\n" +
            "    } catch (_) {}\n" +
            "    return dst;\n" +
            "  } catch (_) {\n" +
            "    return null;\n" +
            "  }\n" +
            "}\n" +
            "const _origDlopen = process.dlopen;\n" +
            "if (typeof _origDlopen === 'function') {\n" +
            "  process.dlopen = function(mod, filename, flags) {\n" +
            "    const hasFlags = arguments.length >= 3;\n" +
            "    if (typeof filename !== 'string' || !filename) {\n" +
            "      return hasFlags ? _origDlopen.call(process, mod, filename, flags) : _origDlopen.call(process, mod, filename);\n" +
            "    }\n" +
            "    const resolved = path.resolve(filename);\n" +
            "    const stageRoot = getAddonStageRoot();\n" +
            "    const alreadyStaged = Boolean(stageRoot && (resolved === stageRoot || resolved.startsWith(stageRoot + path.sep)));\n" +
            "    if (!alreadyStaged && isSharedStorage(resolved)) {\n" +
            "      const staged = stageSharedNativeAddon(resolved);\n" +
            "      if (staged) {\n" +
            "        return hasFlags ? _origDlopen.call(process, mod, staged, flags) : _origDlopen.call(process, mod, staged);\n" +
            "      }\n" +
            "    }\n" +
            "    try {\n" +
            "      return hasFlags ? _origDlopen.call(process, mod, filename, flags) : _origDlopen.call(process, mod, filename);\n" +
            "    } catch (err) {\n" +
            "      const msg = (err && (err.message || String(err))) || '';\n" +
            "      if (!alreadyStaged && DLOPEN_BLOCK_RE.test(msg)) {\n" +
            "        const staged = stageSharedNativeAddon(resolved);\n" +
            "        if (staged && staged !== resolved) {\n" +
            "          return hasFlags ? _origDlopen.call(process, mod, staged, flags) : _origDlopen.call(process, mod, staged);\n" +
            "        }\n" +
            "      }\n" +
            "      throw err;\n" +
            "    }\n" +
            "  };\n" +
            "}\n" +
            "function readShebangInterpreter(filePath) {\n" +
            "  try {\n" +
            "    const fd = fs.openSync(filePath, 'r');\n" +
            "    const buf = Buffer.alloc(160);\n" +
            "    const n = fs.readSync(fd, buf, 0, 160, 0);\n" +
            "    fs.closeSync(fd);\n" +
            "    if (n < 2 || buf[0] !== 0x23 || buf[1] !== 0x21) return null;\n" +
            "    const line = buf.slice(0, n).toString('utf8').split(/\\r?\\n/)[0];\n" +
            "    if (/node(js)?\\b/.test(line) && fs.existsSync(NODE_BIN)) return NODE_BIN;\n" +
            "    if (/python3?\\b/.test(line) && fs.existsSync(PREFIX + '/bin/python')) return PREFIX + '/bin/python';\n" +
            "    return SYS_SH;\n" +
            "  } catch (_) {\n" +
            "    return null;\n" +
            "  }\n" +
            "}\n" +
            "function normalizeOptions(options, forceShell) {\n" +
            "  const opts = options ? Object.assign({}, options) : {};\n" +
            "  if (forceShell) {\n" +
            "    if (!opts.shell || opts.shell === true) opts.shell = SYS_SH;\n" +
            "    else if (typeof opts.shell === 'string') opts.shell = rewritePath(opts.shell);\n" +
            "  } else if (opts.shell === true) {\n" +
            "    opts.shell = SYS_SH;\n" +
            "  } else if (typeof opts.shell === 'string') {\n" +
            "    opts.shell = rewritePath(opts.shell);\n" +
            "  }\n" +
            "  return opts;\n" +
            "}\n" +
            "function wrapExecTarget(file, args, opts) {\n" +
            "  let target = rewritePath(file);\n" +
            "  let argList = Array.isArray(args) ? args.slice() : [];\n" +
            "  if (opts && opts.shell) {\n" +
            "    return { cmd: target, args: argList };\n" +
            "  }\n" +
            "  if (target === 'node' || target === 'nodejs') target = NODE_BIN;\n" +
            "  if (isAppDataBinary(target) && fs.existsSync(target)) {\n" +
            "    const interp = readShebangInterpreter(target);\n" +
            "    if (interp === SYS_SH) return { cmd: SYS_SH, args: [target].concat(argList) };\n" +
            "    if (interp) return { cmd: LINKER, args: [interp, target].concat(argList) };\n" +
            "    return { cmd: LINKER, args: [target].concat(argList) };\n" +
            "  }\n" +
            "  const resolvedTarget = (typeof target === 'string' && target.indexOf('/') !== -1) ? path.resolve(target) : target;\n" +
            "  if (isSharedStorage(resolvedTarget) && fs.existsSync(resolvedTarget)) {\n" +
            "    const interp = readShebangInterpreter(resolvedTarget);\n" +
            "    if (interp === SYS_SH) return { cmd: SYS_SH, args: [resolvedTarget].concat(argList) };\n" +
            "    if (interp) return { cmd: LINKER || interp, args: LINKER ? [interp, resolvedTarget].concat(argList) : [resolvedTarget].concat(argList) };\n" +
            "    if (isElfFile(resolvedTarget)) {\n" +
            "      const staged = stageSharedNativeAddon(resolvedTarget) || resolvedTarget;\n" +
            "      return LINKER ? { cmd: LINKER, args: [staged].concat(argList) } : { cmd: staged, args: argList };\n" +
            "    }\n" +
            "  }\n" +
            "  return { cmd: target, args: argList };\n" +
            "}\n" +
            "const _spawn = cp.spawn;\n" +
            "const _spawnSync = cp.spawnSync;\n" +
            "const _exec = cp.exec;\n" +
            "const _execSync = cp.execSync;\n" +
            "const _execFile = cp.execFile;\n" +
            "const _execFileSync = cp.execFileSync;\n" +
            "const _fork = cp.fork;\n" +
            "cp.spawn = function(file, args, options) {\n" +
            "  if (args && !Array.isArray(args)) { options = args; args = []; }\n" +
            "  const opts = normalizeOptions(options, false);\n" +
            "  const w = wrapExecTarget(file, args, opts);\n" +
            "  return _spawn.call(cp, w.cmd, w.args, opts);\n" +
            "};\n" +
            "cp.spawnSync = function(file, args, options) {\n" +
            "  if (args && !Array.isArray(args)) { options = args; args = []; }\n" +
            "  const opts = normalizeOptions(options, false);\n" +
            "  const w = wrapExecTarget(file, args, opts);\n" +
            "  return _spawnSync.call(cp, w.cmd, w.args, opts);\n" +
            "};\n" +
            "cp.exec = function(command, options, callback) {\n" +
            "  if (typeof options === 'function') { callback = options; options = {}; }\n" +
            "  return _exec.call(cp, command, normalizeOptions(options, true), callback);\n" +
            "};\n" +
            "cp.execSync = function(command, options) {\n" +
            "  return _execSync.call(cp, command, normalizeOptions(options, true));\n" +
            "};\n" +
            "cp.execFile = function(file, args, options, callback) {\n" +
            "  if (typeof args === 'function') { callback = args; args = []; options = {}; }\n" +
            "  else if (args && !Array.isArray(args)) { callback = options; options = args; args = []; }\n" +
            "  else if (typeof options === 'function') { callback = options; options = {}; }\n" +
            "  const opts = normalizeOptions(options, false);\n" +
            "  const w = wrapExecTarget(file, args, opts);\n" +
            "  return _execFile.call(cp, w.cmd, w.args, opts, callback);\n" +
            "};\n" +
            "cp.execFileSync = function(file, args, options) {\n" +
            "  if (args && !Array.isArray(args)) { options = args; args = []; }\n" +
            "  const opts = normalizeOptions(options, false);\n" +
            "  const w = wrapExecTarget(file, args, opts);\n" +
            "  return _execFileSync.call(cp, w.cmd, w.args, opts);\n" +
            "};\n" +
            "cp.fork = function(modulePath, args, options) {\n" +
            "  if (args && !Array.isArray(args)) { options = args; args = []; }\n" +
            "  const argList = Array.isArray(args) ? args.slice() : [];\n" +
            "  const opts = options ? Object.assign({}, options) : {};\n" +
            "  const execPath = rewritePath(opts.execPath || NODE_BIN);\n" +
            "  if (isAppDataBinary(execPath)) {\n" +
            "    const silent = opts.silent;\n" +
            "    const stdio = opts.stdio || (silent ? ['pipe','pipe','pipe','ipc'] : ['inherit','inherit','inherit','ipc']);\n" +
            "    const env = Object.assign({}, process.env, opts.env || {});\n" +
            "    const execArgv = Array.isArray(opts.execArgv) ? opts.execArgv : [];\n" +
            "    return _spawn.call(cp, LINKER, [execPath].concat(execArgv, [modulePath], argList), Object.assign({}, opts, { stdio: stdio, env: env }));\n" +
            "  }\n" +
            "  opts.execPath = execPath;\n" +
            "  return _fork.call(cp, modulePath, argList, opts);\n" +
            "};\n";

        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            fos.write(script.getBytes(StandardCharsets.UTF_8));
        } catch (IOException ignored) {
            // Best-effort preload generation
        }
        //noinspection ResultOfMethodCallIgnored
        outFile.setReadable(true, false);
    }

    private static String jsEscape(String s) {
        return s.replace("\\", "\\\\").replace("'", "\\'");
    }
}
