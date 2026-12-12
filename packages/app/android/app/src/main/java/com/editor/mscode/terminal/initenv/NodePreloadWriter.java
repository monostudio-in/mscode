package com.editor.mscode.terminal.initenv;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/**
 * Writes `$PREFIX/etc/mscode_node_preload.cjs`, loaded automatically via `NODE_OPTIONS`
 * for every native Node.js invocation (`node`, `npm`, `npx`, LSP servers, user scripts).
 *
 * Solves two fundamental Android `targetSdk > 28` + Termux-package incompatibilities:
 *  1. Termux's Node.js binary defaults `child_process` shell to `/data/data/com.termux/files/usr/bin/sh`
 *     (ENOENT under `com.editor.mscode`) -> redirects to `/system/bin/sh` and rewrites
 *     `/data/data/com.termux/files/usr` prefixes to `$PREFIX`.
 *  2. Launching Node via `/system/bin/linker64 "$PREFIX/bin/node"` makes `process.execPath`
 *     point to `linker64`, and direct `execve()` of binaries under `/data/user/` is blocked
 *     by SELinux W^X -> restores `process.execPath` to `$PREFIX/bin/node` and transparently
 *     routes child `spawn`/`spawnSync`/`execFile`/`fork` of app-data binaries via `$MSCODE_LINKER`.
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
            "const TERMUX_PREFIX = '/data/data/com.termux/files/usr';\n" +
            "const PREFIX = process.env.PREFIX || '" + jsEscape(prefixPath) + "';\n" +
            "const NODE_BIN = process.env.MSCODE_NODE_BIN || (PREFIX + '/bin/node');\n" +
            "const LINKER = process.env.MSCODE_LINKER || (fs.existsSync('/system/bin/linker64') ? '/system/bin/linker64' : '/system/bin/linker');\n" +
            "const SYS_SH = '/system/bin/sh';\n" +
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
