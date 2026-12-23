import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import {
  analyzeClipboard,
  analyzeClipboardWithProviders,
  classifyClipboardText,
  clearNameSuggestionProviders,
  registerNameSuggestionProvider,
  sanitizeFileName,
} from '@/features/explorer/smartPaste';

describe('smartPaste pipeline', () => {
  afterEach(() => {
    clearNameSuggestionProviders();
  });

  describe('1. Classifier (filename vs content)', () => {
    const filenameFixtures = [
      '[id].tsx',
      '[...slug].tsx',
      '(auth)/login.tsx',
      "Bob's notes.md",
      'my file (1).txt',
      'a+b.js',
      '$id.php',
      'title.js',
      'src/utils/dbg.ts',
      'Dockerfile',
      '.gitignore',
      'title.js\n',
    ];

    for (const input of filenameFixtures) {
      it(`classifies filename "${input.replace(/\n/g, '\\n')}" as non-pushable filename`, () => {
        const cls = classifyClipboardText(input);
        expect(cls.kind).toBe('filename');

        const analysis = analyzeClipboard(input);
        expect(analysis.pushable).toBe(false);
        expect(analysis.contentToPush).toBe('');
      });
    }

    const contentFixtures = [
      'import React',
      'foo();',
      '{"a":1}',
      'x = 1',
      'const a = 1',
      'line1\nline2',
    ];

    for (const input of contentFixtures) {
      it(`classifies code/text "${input.replace(/\n/g, '\\n')}" as pushable content`, () => {
        const cls = classifyClipboardText(input);
        expect(cls.kind).toBe('content');

        const analysis = analyzeClipboard(input);
        expect(analysis.pushable).toBe(true);
      });
    }
  });

  describe('2. Detection + Top-1 Ranking', () => {
    it('strips AI markdown fences and predicts snake_case Dart class file', () => {
      const input = [
        '```dart',
        'class UserRepo {',
        '  Future<void> fetchUser() async {}',
        '}',
        '```',
      ].join('\n');

      const res = analyzeClipboard(input);
      expect(res.pushable).toBe(true);
      expect(res.preprocess.wasFenced).toBe(true);
      expect(res.contentToPush.includes('```')).toBe(false);
      expect(res.language?.id).toBe('dart');
      expect(res.candidates[0]?.name).toBe('user_repo.dart');
    });

    it('extracts preceding bold filename line (**lib/a.dart**) with path option', () => {
      const input = [
        '**lib/a.dart**',
        '```dart',
        'class HelperA {',
        '  void run() {}',
        '}',
        '```',
      ].join('\n');

      const res = analyzeClipboard(input);
      expect(res.pushable).toBe(true);
      expect(res.preprocess.filenameLineHint).toBe('lib/a.dart');
      expect(res.candidates[0]?.name).toBe('a.dart');
      expect(res.candidates.some((c) => c.name === 'lib/a.dart')).toBe(true);
    });

    it('switches Dart main() + class LoginScreen between main.dart and login_screen.dart based on siblings', () => {
      const input = [
        "import 'package:flutter/material.dart';",
        'void main() => runApp(const LoginScreen());',
        'class LoginScreen extends StatelessWidget {',
        '  const LoginScreen({super.key});',
        '  @override',
        '  Widget build(BuildContext context) => const SizedBox();',
        '}',
      ].join('\n');

      const fresh = analyzeClipboard(input, { siblings: [] });
      expect(fresh.language?.id).toBe('dart');
      expect(fresh.candidates[0]?.name).toBe('main.dart');

      const withMain = analyzeClipboard(input, { siblings: ['main.dart'] });
      expect(withMain.candidates[0]?.name).toBe('login_screen.dart');
    });

    it('detects Java package + public class as Java (not Go)', () => {
      const input = [
        'package com.example.app;',
        '',
        'import java.util.List;',
        '',
        'public class UserService {',
        '    public String findUser() {',
        '        return "ok";',
        '    }',
        '}',
      ].join('\n');

      const res = analyzeClipboard(input);
      expect(res.language?.id).toBe('java');
      expect(res.candidates[0]?.name).toBe('UserService.java');
    });

    it('detects C# namespace + class as OrderService.cs', () => {
      const input = [
        'using System;',
        'using System.Collections.Generic;',
        '',
        'namespace DemoApp.Services {',
        '    public class OrderService {',
        '        public void Process() => Console.WriteLine("ok");',
        '    }',
        '}',
      ].join('\n');

      const res = analyzeClipboard(input);
      expect(res.language?.id).toBe('csharp');
      expect(res.candidates[0]?.name).toBe('OrderService.cs');
    });

    it('detects Go package main as main.go', () => {
      const input = [
        'package main',
        '',
        'import "fmt"',
        '',
        'func main() {',
        '    fmt.Println("hi")',
        '}',
      ].join('\n');

      const res = analyzeClipboard(input);
      expect(res.language?.id).toBe('go');
      expect(res.candidates[0]?.name).toBe('main.go');
    });

    it('detects Python import-only script as python (.py)', () => {
      const input = [
        'import os',
        'import sys',
        '',
        'print(os.getcwd(), sys.version)',
      ].join('\n');

      const res = analyzeClipboard(input);
      expect(res.language?.id).toBe('python');
      expect(res.language?.ext).toBe('.py');
    });

    it('detects pytest test file as test_<module>.py', () => {
      const input = [
        'import pytest',
        'from calc import add',
        '',
        'def test_add():',
        '    assert add(1, 2) == 3',
      ].join('\n');

      const res = analyzeClipboard(input);
      expect(res.language?.id).toBe('python');
      expect(res.candidates[0]?.name).toBe('test_calc.py');
    });

    it('detects Jest test importing ./add as add.test.js and respects .spec convention', () => {
      const input = [
        "import { add } from './add';",
        '',
        "describe('add', () => {",
        "  it('adds two numbers', () => {",
        '    expect(add(1, 2)).toBe(3);',
        '  });',
        '});',
      ].join('\n');

      const resTest = analyzeClipboard(input);
      expect(resTest.language?.id).toBe('javascript');
      expect(resTest.candidates[0]?.name).toBe('add.test.js');

      const resSpec = analyzeClipboard(input, { siblings: ['math.spec.js', 'user.spec.js'] });
      expect(resSpec.candidates[0]?.name).toBe('add.spec.js');
    });

    it('detects React JSX component and excludes imported/param identifiers', () => {
      const input = [
        "import React from 'react';",
        '',
        'export function ProfileCard({ user }) {',
        '  return <div className="card">{user.name}</div>;',
        '}',
      ].join('\n');

      const res = analyzeClipboard(input);
      expect(['jsx', 'tsx']).toContain(res.language?.id);
      expect(res.candidates[0]?.name).toBe('ProfileCard.jsx');
      expect(res.candidates.some((c) => /^React\./i.test(c.name))).toBe(false);
      expect(res.candidates.some((c) => /^user\./i.test(c.name))).toBe(false);
    });

    it('suggests <title> slug for HTML when index.html already exists in siblings', () => {
      const input = [
        '<!DOCTYPE html>',
        '<html>',
        '  <head><title>My Portfolio Site</title></head>',
        '  <body><h1>Welcome</h1></body>',
        '</html>',
      ].join('\n');

      const fresh = analyzeClipboard(input, { siblings: [] });
      expect(fresh.language?.id).toBe('html');
      expect(fresh.candidates[0]?.name).toBe('index.html');

      const existing = analyzeClipboard(input, { siblings: ['index.html'] });
      expect(existing.candidates[0]?.name).toBe('my-portfolio-site.html');
      expect(existing.autoFillName).toBe('my-portfolio-site.html');
    });

    it('recognizes exact special config/build files', () => {
      expect(
        analyzeClipboard('FROM node:20-alpine\nWORKDIR /app\nRUN npm ci\nCMD ["node", "index.js"]').candidates[0]?.name,
      ).toBe('Dockerfile');

      expect(
        analyzeClipboard('{\n  "name": "my-app",\n  "version": "1.0.0",\n  "dependencies": { "react": "^19.0.0" }\n}').candidates[0]?.name,
      ).toBe('package.json');

      expect(
        analyzeClipboard('{\n  "compilerOptions": {\n    "target": "ES2022",\n    "strict": true\n  }\n}').candidates[0]?.name,
      ).toBe('tsconfig.json');

      expect(
        analyzeClipboard('name: flutter_demo\ndependencies:\n  flutter:\n    sdk: flutter\n').candidates[0]?.name,
      ).toBe('pubspec.yaml');

      expect(
        analyzeClipboard('<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.demo">\n  <application/>\n</manifest>').candidates[0]?.name,
      ).toBe('AndroidManifest.xml');

      expect(
        analyzeClipboard('cmake_minimum_required(VERSION 3.20)\nproject(DemoApp)\nadd_executable(demo main.cpp)').candidates[0]?.name,
      ).toBe('CMakeLists.txt');
    });

    it('detects Vue SFC and Android layout XML', () => {
      const vueInput = [
        '<template>',
        '  <button class="btn">{{ label }}</button>',
        '</template>',
        '<script setup lang="ts">',
        'import { defineProps } from "vue";',
        'defineProps<{ label: string }>();',
        '</script>',
      ].join('\n');
      const vueRes = analyzeClipboard(vueInput);
      expect(vueRes.language?.id).toBe('vue');
      expect(vueRes.candidates[0]?.name.endsWith('.vue')).toBe(true);

      const androidLayout = [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<androidx.constraintlayout.widget.ConstraintLayout',
        '    xmlns:android="http://schemas.android.com/apk/res/android"',
        '    xmlns:tools="http://schemas.android.com/tools"',
        '    tools:context=".MainActivity">',
        '</androidx.constraintlayout.widget.ConstraintLayout>',
      ].join('\n');
      const xmlRes = analyzeClipboard(androidLayout);
      expect(xmlRes.language?.id).toBe('xml');
      expect(xmlRes.candidates[0]?.name).toBe('activity_main.xml');
    });
  });

  describe('3. Safety & Sanitization', () => {
    it('strips traversal, Windows drive prefixes, and protects reserved device filenames', () => {
      expect(sanitizeFileName('../../etc/x')).toBe('etc/x');
      expect(sanitizeFileName('C:\\foo\\bar.txt')).toBe('foo/bar.txt');
      expect(sanitizeFileName('con.txt')).toBe('_con.txt');
      expect(sanitizeFileName('PRN')).toBe('_PRN');
    });

    it('refuses binary clipboard payloads containing NUL bytes', () => {
      const res = analyzeClipboard('hello\u0000world\nconst x = 1;');
      expect(res.isBinary).toBe(true);
      expect(res.pushable).toBe(false);
      expect(res.contentToPush).toBe('');
      expect(res.candidates.length).toBe(0);
    });

    it('completes 5 MB paste analysis within 150ms', () => {
      const bigPayload = `${'export const item = 1;\n'.repeat(220_000)}`;
      expect(bigPayload.length).toBeGreaterThan(4_500_000);

      const t0 = performance.now();
      const res = analyzeClipboard(bigPayload);
      const elapsed = performance.now() - t0;

      expect(res.pushable).toBe(true);
      expect(elapsed).toBeLessThan(150);
    });

    it('resists ReDoS polynomial backtracking payloads', () => {
      const nasty = `${'a'.repeat(50_000)}!\n${'/* '.repeat(5_000)}\nconst ok = 1;`;
      const t0 = performance.now();
      const res = analyzeClipboard(nasty);
      const elapsed = performance.now() - t0;

      expect(res.pushable).toBe(true);
      expect(elapsed).toBeLessThan(100);
    });
  });

  describe('4. Policy & Providers', () => {
    it('does not auto-fill ambiguous low-confidence snippets', () => {
      const res = analyzeClipboard('x = 1');
      expect(res.pushable).toBe(true);
      expect(res.autoFillName).toBeNull();
    });

    it('does not auto-fill colliding top candidate and emits _2 collision variant', () => {
      const input = 'export class WidgetBox {\n  render(): number { return 1; }\n}';
      const res = analyzeClipboard(input, { siblings: ['WidgetBox.ts'] });
      expect(res.candidates[0]?.name).toBe('WidgetBox.ts');
      expect(res.candidates[0]?.exists).toBe(true);
      expect(res.candidates.some((c) => c.name === 'WidgetBox_2.ts')).toBe(true);
      expect(res.autoFillName).toBeNull();
    });

    it('merges async NameSuggestionProviders safely while tolerating failures/timeouts', async () => {
      registerNameSuggestionProvider({
        id: 'good-provider',
        label: 'Test Provider',
        priority: 1,
        timeoutMs: 100,
        suggest: async () => [
          {
            fileName: 'smart_suggested.ts',
            explicitName: true,
            reasonCode: 'provider',
            weight: 95,
            evidence: [{ reasonCode: 'provider', weight: 95, detail: 'ai' }],
          },
        ],
      });

      registerNameSuggestionProvider({
        id: 'broken-provider',
        label: 'Broken Provider',
        priority: 2,
        timeoutMs: 25,
        suggest: async () => {
          throw new Error('boom');
        },
      });

      const input = 'export function computeScore(n: number): number { return n * 2; }';
      const offline = analyzeClipboard(input);
      const merged = await analyzeClipboardWithProviders(input);

      expect(merged.contentToPush).toBe(offline.contentToPush);
      expect(merged.candidates.some((c) => c.name === 'smart_suggested.ts')).toBe(true);
    });
  });

  describe('5. Architecture Guards', () => {
    it('keeps smart-name core pure TypeScript (no React, Capacitor, @monostudio/editor, DOM, Node) and every file <= 300 lines', () => {
      const coreDir = path.resolve(import.meta.dir, '../../../smart-name/src');
      const appAdapterDir = path.resolve(import.meta.dir, '../../src/features/explorer/smartPaste');
      const walk = (dir: string, acc: string[] = []): string[] => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full, acc);
          else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) acc.push(full);
        }
        return acc;
      };

      if (fs.existsSync(coreDir)) {
        const coreFiles = walk(coreDir);
        expect(coreFiles.length).toBeGreaterThan(10);

        for (const file of coreFiles) {
          const content = fs.readFileSync(file, 'utf8');
          const lineCount = content.split(/\r?\n/).length;
          expect(lineCount).toBeLessThanOrEqual(300);
          expect(content).not.toMatch(/from\s+['"]react['"]/);
          expect(content).not.toMatch(/from\s+['"]@capacitor\//);
          expect(content).not.toMatch(/from\s+['"]@mono\/editor/);
          expect(content).not.toMatch(/from\s+['"]node:/);
          expect(content).not.toMatch(/cranonic/i);
        }
      }

      const adapterFiles = walk(appAdapterDir);
      expect(adapterFiles.length).toBeGreaterThan(0);
      for (const file of adapterFiles) {
        const content = fs.readFileSync(file, 'utf8');
        const lineCount = content.split(/\r?\n/).length;
        expect(lineCount).toBeLessThanOrEqual(300);
        expect(content).not.toMatch(/from\s+['"]react['"]/);
        expect(content).not.toMatch(/from\s+['"]@capacitor\//);
      }
    });
  });
});
