package com.editor.mscode.terminal.initenv;

import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/**
 * Writes $PREFIX/etc/mscode_npm_bins.js once from Java.
 *
 * On Android shared storage (/storage/emulated/0, /sdcard), npm runs with
 * npm_config_bin_links=false because FUSE/sdcardfs rejects symlinks (EACCES).
 * As a result, node_modules/.bin/* does not exist, causing `npm run dev` to fail
 * with `/system/bin/sh: vite: inaccessible or not found`.
 *
 * This helper generates executable shell shims inside app-private $TMPDIR
 * (where chmod +x works) for every package `bin` entry under node_modules,
 * so `npm run`, `npm start`, `npm test`, and `npx` all work without symlinks
 * on shared storage.
 */
public final class NpmBinShimWriter {
    private static final String TAG = "NpmBinShimWriter";

    private NpmBinShimWriter() {}

    public static void write(String prefix) {
        if (prefix == null || prefix.isEmpty()) return;
        File etc = new File(prefix, "etc");
        if (!etc.isDirectory() && !etc.mkdirs()) return;

        String script =
            "'use strict';\n"
          + "const fs = require('fs');\n"
          + "const path = require('path');\n"
          + "const crypto = require('crypto');\n"
          + "\n"
          + "const PREFIX = process.env.PREFIX || '';\n"
          + "const TMP_BASE = process.env.TMPDIR || (PREFIX ? path.join(PREFIX, 'tmp') : '/tmp');\n"
          + "const NODE_BIN = PREFIX ? path.join(PREFIX, 'bin', 'node') : process.execPath;\n"
          + "const LINKER = process.env.MSCODE_LINKER || '';\n"
          + "\n"
          + "function isValidBinName(name) {\n"
          + "  return typeof name === 'string' && name.length > 0 && !/[\\/\\\\\\0\\s]/.test(name) && name !== '.' && name !== '..';\n"
          + "}\n"
          + "\n"
          + "function shQuote(s) {\n"
          + "  return \"'\" + String(s).replace(/'/g, \"'\\\\''\") + \"'\";\n"
          + "}\n"
          + "\n"
          + "function findNodeModulesChain(startDir) {\n"
          + "  const chain = [];\n"
          + "  let cur = path.resolve(startDir);\n"
          + "  const root = path.parse(cur).root;\n"
          + "  for (let i = 0; i < 24; i++) {\n"
          + "    const nm = path.join(cur, 'node_modules');\n"
          + "    try {\n"
          + "      if (fs.statSync(nm).isDirectory()) chain.push(nm);\n"
          + "    } catch {}\n"
          + "    if (cur === root) break;\n"
          + "    const next = path.dirname(cur);\n"
          + "    if (next === cur) break;\n"
          + "    cur = next;\n"
          + "  }\n"
          + "  return chain;\n"
          + "}\n"
          + "\n"
          + "function collectPackageBins(pkgDir, bins) {\n"
          + "  const pkgJsonPath = path.join(pkgDir, 'package.json');\n"
          + "  let pkg;\n"
          + "  try {\n"
          + "    pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));\n"
          + "  } catch {\n"
          + "    return;\n"
          + "  }\n"
          + "  if (!pkg || !pkg.bin) return;\n"
          + "  const add = (name, relTarget) => {\n"
          + "    if (!isValidBinName(name) || typeof relTarget !== 'string' || !relTarget.trim()) return;\n"
          + "    const target = path.resolve(pkgDir, relTarget);\n"
          + "    if (bins.has(name)) return;\n"
          + "    try {\n"
          + "      if (fs.statSync(target).isFile()) bins.set(name, target);\n"
          + "    } catch {}\n"
          + "  };\n"
          + "  if (typeof pkg.bin === 'string') {\n"
          + "    const fallback = typeof pkg.name === 'string' ? pkg.name.replace(/^@[^/]+\\//, '') : path.basename(pkgDir);\n"
          + "    add(fallback, pkg.bin);\n"
          + "  } else if (typeof pkg.bin === 'object') {\n"
          + "    for (const [name, relTarget] of Object.entries(pkg.bin)) {\n"
          + "      add(name, relTarget);\n"
          + "    }\n"
          + "  }\n"
          + "}\n"
          + "\n"
          + "function readFirstLine(filePath) {\n"
          + "  let fd = -1;\n"
          + "  try {\n"
          + "    fd = fs.openSync(filePath, 'r');\n"
          + "    const buf = Buffer.alloc(160);\n"
          + "    const n = fs.readSync(fd, buf, 0, buf.length, 0);\n"
          + "    return buf.slice(0, n).toString('utf8').split(/\\r?\\n/)[0] || '';\n"
          + "  } catch {\n"
          + "    return '';\n"
          + "  } finally {\n"
          + "    if (fd >= 0) { try { fs.closeSync(fd); } catch {} }\n"
          + "  }\n"
          + "}\n"
          + "\n"
          + "function buildShimContent(target) {\n"
          + "  const first = readFirstLine(target);\n"
          + "  const lower = target.toLowerCase();\n"
          + "  const isElf = first.startsWith('\\u007fELF');\n"
          + "  const isNodeScript = !isElf && (/\\.(?:cjs|mjs|js)$/.test(lower) || /^#!.*\\bnode(?:js)?\\b/.test(first) || !first.startsWith('#!'));\n"
          + "  const qTarget = shQuote(target);\n"
          + "  const qNode = shQuote(NODE_BIN);\n"
          + "  if (isNodeScript) {\n"
          + "    if (LINKER) {\n"
          + "      return '#!/system/bin/sh\\nif [ -n \"$MSCODE_LINKER\" ] && [ -f ' + qNode + ' ]; then\\n  exec \"$MSCODE_LINKER\" ' + qNode + ' ' + qTarget + ' \"$@\"\\nelif [ -x ' + qNode + ' ]; then\\n  exec ' + qNode + ' ' + qTarget + ' \"$@\"\\nelse\\n  exec node ' + qTarget + ' \"$@\"\\nfi\\n';\n"
          + "    }\n"
          + "    return '#!/system/bin/sh\\nif [ -x ' + qNode + ' ]; then\\n  exec ' + qNode + ' ' + qTarget + ' \"$@\"\\nelse\\n  exec node ' + qTarget + ' \"$@\"\\nfi\\n';\n"
          + "  }\n"
          + "  if (/^#!.*\\bbash\\b/.test(first) && PREFIX) {\n"
          + "    const qBash = shQuote(path.join(PREFIX, 'bin', 'bash'));\n"
          + "    return '#!/system/bin/sh\\nif [ -n \"$MSCODE_LINKER\" ] && [ -f ' + qBash + ' ]; then\\n  exec \"$MSCODE_LINKER\" ' + qBash + ' ' + qTarget + ' \"$@\"\\nfi\\nexec /system/bin/sh ' + qTarget + ' \"$@\"\\n';\n"
          + "  }\n"
          + "  if (/^#!.*\\bsh\\b/.test(first)) {\n"
          + "    return '#!/system/bin/sh\\nexec /system/bin/sh ' + qTarget + ' \"$@\"\\n';\n"
          + "  }\n"
          + "  return '#!/system/bin/sh\\nif [ -n \"$MSCODE_LINKER\" ]; then\\n  exec \"$MSCODE_LINKER\" ' + qTarget + ' \"$@\"\\nfi\\nexec ' + qTarget + ' \"$@\"\\n';\n"
          + "}\n"
          + "\n"
          + "const chain = findNodeModulesChain(process.cwd());\n"
          + "if (chain.length === 0) process.exit(0);\n"
          + "\n"
          + "const bins = new Map();\n"
          + "for (const nm of chain) {\n"
          + "  let entries;\n"
          + "  try {\n"
          + "    entries = fs.readdirSync(nm, { withFileTypes: true });\n"
          + "  } catch {\n"
          + "    continue;\n"
          + "  }\n"
          + "  for (const ent of entries) {\n"
          + "    if (!ent.name || ent.name.startsWith('.')) continue;\n"
          + "    if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;\n"
          + "    if (ent.name.startsWith('@')) {\n"
          + "      const scopeDir = path.join(nm, ent.name);\n"
          + "      let scoped;\n"
          + "      try {\n"
          + "        scoped = fs.readdirSync(scopeDir, { withFileTypes: true });\n"
          + "      } catch {\n"
          + "        continue;\n"
          + "      }\n"
          + "      for (const s of scoped) {\n"
          + "        if (!s.name || s.name.startsWith('.')) continue;\n"
          + "        if (s.isDirectory() || s.isSymbolicLink()) {\n"
          + "          collectPackageBins(path.join(scopeDir, s.name), bins);\n"
          + "        }\n"
          + "      }\n"
          + "    } else {\n"
          + "      collectPackageBins(path.join(nm, ent.name), bins);\n"
          + "    }\n"
          + "  }\n"
          + "}\n"
          + "\n"
          + "if (bins.size === 0) process.exit(0);\n"
          + "\n"
          + "const hash = crypto.createHash('sha1').update(chain.join('|')).digest('hex').slice(0, 12);\n"
          + "const shimDir = path.join(TMP_BASE, 'mscode-npm-bins-' + hash);\n"
          + "fs.mkdirSync(shimDir, { recursive: true });\n"
          + "\n"
          + "// Ensure `node` inside /system/bin/sh child scripts uses MSCODE_LINKER.\n"
          + "const nodeShim = '#!/system/bin/sh\\nif [ -n \"$MSCODE_LINKER\" ] && [ -f ' + shQuote(NODE_BIN) + ' ]; then\\n  exec \"$MSCODE_LINKER\" ' + shQuote(NODE_BIN) + ' \"$@\"\\nfi\\nexec ' + shQuote(NODE_BIN) + ' \"$@\"\\n';\n"
          + "const expected = new Set(['node']);\n"
          + "const writeShim = (name, content) => {\n"
          + "  const outPath = path.join(shimDir, name);\n"
          + "  let prev = null;\n"
          + "  try { prev = fs.readFileSync(outPath, 'utf8'); } catch {}\n"
          + "  if (prev !== content) {\n"
          + "    fs.writeFileSync(outPath, content, { mode: 0o755 });\n"
          + "  }\n"
          + "  try { fs.chmodSync(outPath, 0o755); } catch {}\n"
          + "};\n"
          + "writeShim('node', nodeShim);\n"
          + "for (const [name, target] of bins.entries()) {\n"
          + "  expected.add(name);\n"
          + "  writeShim(name, buildShimContent(target));\n"
          + "}\n"
          + "try {\n"
          + "  for (const existing of fs.readdirSync(shimDir)) {\n"
          + "    if (!expected.has(existing)) {\n"
          + "      try { fs.unlinkSync(path.join(shimDir, existing)); } catch {}\n"
          + "    }\n"
          + "  }\n"
          + "} catch {}\n"
          + "\n"
          + "process.stdout.write(shimDir);\n";

        File out = new File(etc, "mscode_npm_bins.js");
        try (FileOutputStream fos = new FileOutputStream(out)) {
            fos.write(script.getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            Log.w(TAG, "mscode_npm_bins.js write failed: " + e.getMessage());
            return;
        }
        //noinspection ResultOfMethodCallIgnored
        out.setReadable(true, false);
    }
}
