import { describe, expect, test } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  validateAndBuildExtensionId,
  validateSemver,
  isVersionStrictlyGreater,
  validateTextFields,
} from '../../sdk/docs-site/api/_lib/validation';
import { verifyHmacCallbackSignature } from '../../sdk/docs-site/api/_lib/hmac';
import {
  resolveNlsString as webResolveNlsString,
  resolveNlsDeep as webResolveNlsDeep,
  hasNlsTokens,
  parseSafeReviewMarkdown,
} from '../../sdk/docs-site/src/utils/nlsResolver';
import {
  resolveNlsForExtension,
  resolveNlsString as appResolveNlsString,
  humanizeNlsKey,
} from '../src/features/extensions/services/extensionNls';
import {
  assertVersionInstallable,
  compareAppSemver,
  computeSha256Hex,
  verifyPackageIntegrity,
} from '../src/features/extensions/services/extensionIntegrity';

const REPO_ROOT = path.resolve(import.meta.dir, '../../..');
const EXTERNAL_DIR = path.join(REPO_ROOT, 'packages/external');
const MIGRATIONS_DIR = path.join(REPO_ROOT, 'packages/sdk/supabase/migrations');

function stripJsonc(raw: string): string {
  let out = '';
  let inStr = false;
  let escaped = false;
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inStr) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      i++;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

describe('1. Dot-tolerant ID Grammar & Real Extension Manifests', () => {
  test('validates dot-containing IDs without doubling publisher prefix', () => {
    const cpp = validateAndBuildExtensionId('monostudio', 'language-support.cpp', {
      allowReserved: true,
    });
    expect(cpp.ok).toBe(true);
    expect(cpp.value?.registryId).toBe('monostudio.language-support.cpp');

    const alreadyPrefixed = validateAndBuildExtensionId('acme', 'acme.code-runner');
    expect(alreadyPrefixed.ok).toBe(true);
    expect(alreadyPrefixed.value?.registryId).toBe('acme.code-runner');

    const single = validateAndBuildExtensionId('sourav-chand', 'code-runner');
    expect(single.ok).toBe(true);
    expect(single.value?.registryId).toBe('sourav-chand.code-runner');
  });

  test('enforces reserved namespaces and blocks imitated prefixes for regular publishers', () => {
    const reservedPub = validateAndBuildExtensionId('monostudio', 'my-ext');
    expect(reservedPub.ok).toBe(false);

    const imitated = validateAndBuildExtensionId('random-dev', 'ms-python.python');
    expect(imitated.ok).toBe(false);

    const badChars = validateAndBuildExtensionId('acme', '../escape');
    expect(badChars.ok).toBe(false);
  });

  test('validates every real manifest in packages/external/*', () => {
    if (!fs.existsSync(EXTERNAL_DIR)) return;
    const entries = fs.readdirSync(EXTERNAL_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
    let checked = 0;

    for (const dir of entries) {
      const extDir = path.join(EXTERNAL_DIR, dir.name);
      const manifestPath = fs.existsSync(path.join(extDir, 'manifest.json'))
        ? path.join(extDir, 'manifest.json')
        : fs.existsSync(path.join(extDir, 'manifest.jsonc'))
          ? path.join(extDir, 'manifest.jsonc')
          : null;
      if (!manifestPath) continue;

      const manifest = JSON.parse(stripJsonc(fs.readFileSync(manifestPath, 'utf8')));
      const id = String(manifest.id || '').trim().toLowerCase();
      const version = String(manifest.version || '').trim();

      const idRes = validateAndBuildExtensionId('monostudio', id, {
        allowReserved: true,
        allowImitatedPrefix: true,
      });
      expect(idRes.ok).toBe(true);

      const verRes = validateSemver(version);
      expect(verRes.ok).toBe(true);
      checked++;
    }

    expect(checked).toBeGreaterThan(0);
  });

  test('enforces strict SemVer bumps and rejects raw %key% text fields', () => {
    expect(isVersionStrictlyGreater('1.0.1', '1.0.0')).toBe(true);
    expect(isVersionStrictlyGreater('1.0.0', '1.0.0')).toBe(false);
    expect(isVersionStrictlyGreater('0.9.9', '1.0.0')).toBe(false);

    const rawToken = validateTextFields({ name: '%ext.name%', shortDescription: 'ok' });
    expect(rawToken.ok).toBe(false);
  });
});

describe('2. Installer SHA-256, Yanked, and MinAppVersion Guards', () => {
  test('verifies matching SHA-256 and rejects tampered archives before extraction', async () => {
    const payload = new TextEncoder().encode('mono-studio-verified-package-bytes').buffer;
    const expectedHash = await computeSha256Hex(payload);
    expect(expectedHash).toMatch(/^[0-9a-f]{64}$/);

    // Valid digest passes
    await expect(verifyPackageIntegrity(payload, expectedHash, payload.byteLength)).resolves.toBe(expectedHash);

    // Tampered bytes fail before extraction
    const tampered = new TextEncoder().encode('mono-studio-TAMPERED-package-bytes').buffer;
    await expect(verifyPackageIntegrity(tampered, expectedHash, tampered.byteLength)).rejects.toThrow(
      /checksum mismatch|integrity/i,
    );

    // Missing hash fails when required
    await expect(verifyPackageIntegrity(payload, '', payload.byteLength)).rejects.toThrow(/sha-256|hash/i);
  });

  test('refuses yanked, removed, and incompatible minAppVersion releases', () => {
    expect(() =>
      assertVersionInstallable({
        version: '1.2.0',
        status: 'yanked',
        yankedReason: 'Critical crash',
      }),
    ).toThrow(/yanked/i);

    expect(() =>
      assertVersionInstallable({
        version: '1.2.0',
        status: 'removed',
      }),
    ).toThrow(/removed|unavailable|not available/i);

    expect(() =>
      assertVersionInstallable(
        {
          version: '1.2.0',
          status: 'published',
          minAppVersion: '99.0.0',
        },
        '1.0.0',
      ),
    ).toThrow(/requires Mono Studio/i);

    expect(() =>
      assertVersionInstallable(
        {
          version: '1.2.0',
          status: 'published',
          minAppVersion: '1.0.0',
        },
        '1.2.0',
      ),
    ).not.toThrow();

    expect(compareAppSemver('1.2.0', '1.1.9')).toBeGreaterThan(0);
    expect(compareAppSemver('1.0.0', '2.0.0')).toBeLessThan(0);
  });
});

describe('3. Hardened HMAC Callback Signature Verification', () => {
  const secret = 'test-webhook-hmac-secret-32-chars-minimum';
  const uploadId = '11111111-2222-3333-4444-555555555555';
  const nonce = 'abcdef0123456789abcdef0123456789';
  const rawBody = JSON.stringify({ outcome: 'published', sha256: 'a'.repeat(64) });

  function sign(ts: number, uId = uploadId, n = nonce, body = rawBody): string {
    const bodyHash = crypto.createHash('sha256').update(body, 'utf8').digest('hex');
    const canonical = `${ts}.${uId}.${n}.${bodyHash}`;
    return crypto.createHmac('sha256', secret).update(canonical).digest('hex');
  }

  test('accepts valid timestamped HMAC signature', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const sig = sign(nowSec);
    const res = verifyHmacCallbackSignature({
      secret,
      timestamp: String(nowSec),
      uploadId,
      nonce,
      signature: sig,
      rawBody,
    });
    expect(res.ok).toBe(true);
  });

  test('rejects invalid signature, body tampering, and timestamp skew > 5 min', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const sig = sign(nowSec);

    // Wrong signature
    expect(
      verifyHmacCallbackSignature({
        secret,
        timestamp: String(nowSec),
        uploadId,
        nonce,
        signature: '0'.repeat(64),
        rawBody,
      }).ok,
    ).toBe(false);

    // Body tampered after signing
    expect(
      verifyHmacCallbackSignature({
        secret,
        timestamp: String(nowSec),
        uploadId,
        nonce,
        signature: sig,
        rawBody: rawBody + ' ',
      }).ok,
    ).toBe(false);

    // Timestamp > 5 minutes old
    const expiredTs = nowSec - 360;
    expect(
      verifyHmacCallbackSignature({
        secret,
        timestamp: String(expiredTs),
        uploadId,
        nonce,
        signature: sign(expiredTs),
        rawBody,
      }).ok,
    ).toBe(false);
  });
});

describe('4. Universal %key% NLS Resolution (App & Website) + Safe Review Markdown', () => {
  const cppNls = {
    default: {
      'ext.name': 'C/C++ Language Support',
      'ext.description': 'Clangd LSP, IntelliSense, formatting, and diagnostics for C and C++.',
      'command.startServer': 'Start C/C++ Language Server',
      'command.stopServer': 'Stop C/C++ Language Server',
    },
    bn: {
      'ext.name': 'C/C++ ভাষা সমর্থন',
    },
  };

  test('resolves %ext.name%, %ext.description%, %command.startServer%, %command.stopServer% cleanly', () => {
    expect(webResolveNlsString('%ext.name%', cppNls, 'en', 'language-support.cpp')).toBe(
      'C/C++ Language Support',
    );
    expect(webResolveNlsString('%ext.name%', cppNls, 'bn-IN', 'language-support.cpp')).toBe(
      'C/C++ ভাষা সমর্থন',
    );
    expect(webResolveNlsString('%ext.description%', cppNls, 'en', 'language-support.cpp')).toContain(
      'Clangd LSP',
    );

    const resolvedContribs = webResolveNlsDeep(
      {
        commands: [
          { command: 'cpp.startServer', title: '%command.startServer%' },
          { command: 'cpp.stopServer', title: '%command.stopServer%' },
        ],
      },
      cppNls,
      'en',
      'language-support.cpp',
    );
    expect(resolvedContribs.commands[0].title).toBe('Start C/C++ Language Server');
    expect(resolvedContribs.commands[1].title).toBe('Stop C/C++ Language Server');
    expect(hasNlsTokens(resolvedContribs)).toBe(false);
  });

  test('app resolver never leaks raw %...% tokens even when manifest_nls is missing', () => {
    expect(appResolveNlsString('%ext.name%', cppNls.default, {}, {}, 'language-support.cpp')).toBe(
      'C/C++ Language Support',
    );
    expect(resolveNlsForExtension('language-support.cpp', '%command.startServer%', undefined, 'en')).toBe(
      'Start Server',
    );
    expect(resolveNlsForExtension('language-support.cpp', '%command.stopServer%', undefined, 'en')).toBe(
      'Stop Server',
    );
    expect(humanizeNlsKey('ext.name', 'monostudio.language-support.cpp')).toBe('Cpp');
    expect(resolveNlsForExtension('monostudio.code-runner', '%ext.name%', {}, 'en')).not.toContain('%');
  });

  test('safe review markdown parses allowed inline tokens and blocks javascript: URLs / raw HTML', () => {
    const parsed = parseSafeReviewMarkdown(
      'Great **LSP** with `clangd`! Visit [Docs](https://monostudio-code.vercel.app) and [Bad](javascript:alert(1)) <script>x</script>',
    );
    expect(parsed.length).toBe(1);
    const links = parsed[0].filter((t) => t.type === 'link');
    expect(links.length).toBe(1);
    expect(links[0].type === 'link' && links[0].href).toBe('https://monostudio-code.vercel.app/');
    // Raw HTML remains plain text (rendered by React text nodes, never innerHTML)
    const textJoined = parsed[0]
      .filter((t) => t.type === 'text')
      .map((t) => t.text)
      .join('');
    expect(textJoined).toContain('<script>x</script>');
    expect(textJoined).toContain('javascript:alert(1)');
  });
});

describe('5. SQL Migration RLS, Triggers, Dedupe Index & Admin Protections', () => {
  const sqlFiles = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const sql = sqlFiles.map((f) => fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8')).join('\n');

  test('keeps each SQL migration file compact enough for Supabase SQL Editor', () => {
    expect(sqlFiles.length).toBe(4);
    for (const file of sqlFiles) {
      const bytes = fs.statSync(path.join(MIGRATIONS_DIR, file)).size;
      expect(bytes).toBeLessThan(16 * 1024);
    }
  });

  test('enables Row Level Security across all marketplace tables', () => {
    for (const table of [
      'admins',
      'publishers',
      'publisher_tokens',
      'extensions',
      'extension_versions',
      'extension_reviews',
      'extension_replies',
      'review_reports',
      'download_events',
      'audit_log',
      'rate_limits',
    ]) {
      expect(sql).toMatch(new RegExp(`ALTER TABLE public\\.${table}\\s+ENABLE ROW LEVEL SECURITY;`, 'i'));
    }
  });

  test('defines single 1-5 rating constraint, reply depth <= 3 trigger, N=5 report auto-hide, and download dedupe', () => {
    expect(sql).toMatch(/rating\s+SMALLINT\s+NOT NULL\s+CHECK\s*\(rating BETWEEN 1 AND 5\)/i);
    expect(sql).toContain('Maximum reply nesting depth (3) reached');
    expect(sql).toContain('v_auto_hide_n    CONSTANT INTEGER := 5');
    expect(sql).toContain('PRIMARY KEY (ext_id, version, device_hash, day)');
    expect(sql).toContain('public.is_admin(auth.uid())');
    expect(sql).toContain('public.is_service_role()');
    expect(sql).toContain('ALTER PUBLICATION supabase_realtime ADD TABLE public.extension_reviews');
    expect(sql).toContain('ALTER PUBLICATION supabase_realtime ADD TABLE public.extension_replies');
    expect(sql).toContain('e.downloads_total = p_cursor_downloads AND e.id > p_cursor_id');
    expect(sql).not.toContain('(e.downloads_total, e.id) < (p_cursor_downloads, p_cursor_id)');
  });

  test('keeps Vercel Serverless Function count within Hobby plan limit (<= 12) and orders vercel.json functions properly', () => {
    const apiDir = path.join(REPO_ROOT, 'packages/sdk/docs-site/api');
    const collectFunctions = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('_')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...collectFunctions(full));
        else if (/\.(ts|js|mjs|cjs)$/.test(entry.name)) out.push(path.relative(apiDir, full));
      }
      return out;
    };
    const fnFiles = collectFunctions(apiDir).sort();
    expect(fnFiles.length).toBeGreaterThan(0);
    expect(fnFiles.length).toBeLessThanOrEqual(12);

    const vercelConfig = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'packages/sdk/docs-site/vercel.json'), 'utf8'),
    );
    const fnKeys = Object.keys(vercelConfig.functions || {});
    expect(fnKeys[fnKeys.length - 1]).toBe('api/**/*.ts');
    expect(fs.existsSync(path.join(apiDir, '_README.md'))).toBe(true);
  });
});
