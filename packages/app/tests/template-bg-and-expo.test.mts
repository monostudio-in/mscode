import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_TEMPLATE_BACKGROUNDS,
  isCreateExpoAppCommand,
  prepareScaffoldCommand,
  resolveTemplateBackgroundStyle,
  shouldSkipPreScaffoldFiles,
} from '../src/features/templates/templateHelpers';

test('java default background fades from white to subtle red toward bottom', () => {
  const style = resolveTemplateBackgroundStyle({
    id: 'java',
    thumbnail: 'https://example.com/java/icon.png',
  });
  assert.ok(style.background?.startsWith('linear-gradient(180deg, #ffffff'));
  assert.match(style.background ?? '', /#f8d2ce/);
});

test('all 20 built-in templates have default backgrounds defined', () => {
  const expectedIds = [
    'java', 'python', 'rust', 'cpp', 'kotlin', 'dart', 'html', 'vanilla-js',
    'typescript', 'react-vite', 'vue-vite', 'node-express', 'php-lamp',
    'bash-script', 'sql-sqlite', 'json-config', 'markdown-docs', 'expo-web',
    'mono-extension', 'blank-file',
  ];
  for (const id of expectedIds) {
    assert.ok(DEFAULT_TEMPLATE_BACKGROUNDS[id], `Missing default background for ${id}`);
    const resolved = resolveTemplateBackgroundStyle({ id, thumbnail: 'https://example.com/icon.png' });
    assert.ok(resolved.background, `Expected resolved background for ${id}`);
  }
});

test('explicit color, gradient, and image backgrounds override defaults', () => {
  const colorBg = resolveTemplateBackgroundStyle({
    id: 'java',
    thumbnail: { urls: ['https://example.com/java.png'], background: '#112233' },
  });
  assert.equal(colorBg.backgroundColor, '#112233');

  const gradBg = resolveTemplateBackgroundStyle({
    id: 'java',
    thumbnail: {
      urls: ['https://example.com/java.png'],
      background: { type: 'gradient', angle: 135, colors: ['#ffffff', '#ff0000'] },
    },
  });
  assert.equal(gradBg.background, 'linear-gradient(135deg, #ffffff, #ff0000)');

  const imgBgStr = resolveTemplateBackgroundStyle({
    id: 'java',
    thumbnail: { urls: ['https://example.com/java.png'], background: 'https://cdn.example.com/bg.webp' },
  });
  assert.equal(imgBgStr.backgroundImage, 'url("https://cdn.example.com/bg.webp")');
  assert.equal(imgBgStr.backgroundSize, 'cover');

  const imgBgObj = resolveTemplateBackgroundStyle({
    id: 'python',
    thumbnail: {
      urls: ['https://example.com/py.png'],
      background: {
        type: 'image',
        image: 'https://cdn.example.com/py-bg.png',
        overlay: 'linear-gradient(180deg, rgba(255,255,255,0.6), rgba(255,255,255,0.2))',
        size: 'contain',
      },
    },
  });
  assert.ok(imgBgObj.backgroundImage?.includes('linear-gradient'));
  assert.ok(imgBgObj.backgroundImage?.includes('https://cdn.example.com/py-bg.png'));
  assert.equal(imgBgObj.backgroundSize, 'contain');
});

test('prepareScaffoldCommand wraps create-expo-app against .mscode collisions and Alpine proot issues', () => {
  const cmd = 'npx -y create-expo-app@latest . --template blank-typescript --yes';
  assert.equal(isCreateExpoAppCommand(cmd), true);

  const alpine = prepareScaffoldCommand(cmd, 'alpine');
  assert.ok(alpine.includes('/root/.mscode-fix-net.js'));
  assert.ok(alpine.includes('NODE_OPTIONS'));
  assert.ok(alpine.includes('mv .mscode "$_ms_tmp"'));
  assert.ok(alpine.includes('mv "$_ms_tmp" .mscode'));
  assert.ok(alpine.includes('lightningcss-linux-arm64-musl'));

  const native = prepareScaffoldCommand(cmd, 'native');
  assert.ok(native.includes('mv .mscode "$_ms_tmp"'));
  assert.ok(!native.includes('/root/.mscode-fix-net.js'));
  assert.ok(!native.includes('lightningcss-linux-arm64-musl'));

  const other = 'npm create vite@latest .';
  assert.equal(isCreateExpoAppCommand(other), false);
  assert.equal(shouldSkipPreScaffoldFiles(other), false);
  assert.equal(shouldSkipPreScaffoldFiles(cmd), true);
  assert.equal(prepareScaffoldCommand(other, 'alpine'), other);
});

test('prepareScaffoldCommand moves both .mscode and README.md aside in a real shell', () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'mscode-expo-test-'));
  const proj = path.join(parent, 'expo_app_test');
  try {
    fs.mkdirSync(path.join(proj, '.mscode'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.mscode', 'settings.json'), '{"terminal.defaultExecMode":"native"}');
    fs.writeFileSync(path.join(proj, 'README.md'), 'old-placeholder');

    // Case 1: inner create-expo-app sees empty dir and writes a new README.md
    const okInner = 'true create-expo-app && test ! -e .mscode && test ! -e README.md && echo new-expo-readme > README.md';
    const okCmd = prepareScaffoldCommand(okInner, 'native');
    execFileSync('sh', ['-c', okCmd], { cwd: proj });
    assert.equal(fs.existsSync(path.join(proj, '.mscode', 'settings.json')), true);
    assert.equal(fs.readFileSync(path.join(proj, 'README.md'), 'utf8').trim(), 'new-expo-readme');

    // Case 2: inner create-expo-app fails without writing README.md -> original README.md restored
    fs.writeFileSync(path.join(proj, 'README.md'), 'old-placeholder');
    const failInner = 'true create-expo-app && test ! -e .mscode && test ! -e README.md && exit 7';
    const failCmd = prepareScaffoldCommand(failInner, 'native');
    let rc = 0;
    try {
      execFileSync('sh', ['-c', failCmd], { cwd: proj });
    } catch (err: any) {
      rc = err.status;
    }
    assert.equal(rc, 7);
    assert.equal(fs.existsSync(path.join(proj, '.mscode', 'settings.json')), true);
    assert.equal(fs.readFileSync(path.join(proj, 'README.md'), 'utf8'), 'old-placeholder');
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
