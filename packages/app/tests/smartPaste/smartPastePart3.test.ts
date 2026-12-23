import { describe, expect, it } from 'bun:test';
import {
  analyzeClipboard,
  classifyClipboardText,
  createEngine,
} from '@/features/explorer/smartPaste';

const USER_VUE_SFC = `<script setup lang="ts">
import { ref, computed } from 'vue';

interface Task {
  id: number;
  title: string;
  done: boolean;
}

const props = defineProps<{
  projectName: string;
  maxTasks?: number;
}>();

const newTask = ref<string>('');
const tasks = ref<Task[]>([
  { id: 1, title: 'Setup Vue LSP in Mono Studio', done: true },
  { id: 2, title: 'Test TypeScript diagnostics', done: false },
]);

const pendingCount = computed<number>(() => {
  return tasks.value.filter((task) => !task.done).length;
});

function addTask(): void {
  const trimmed = newTask.value.trim();
  if (!trimmed) return;
  tasks.value.push({ id: Date.now(), title: trimmed, done: false });
  newTask.value = '';
}
</script>

<template>
  <div class="container">
    <h1>{{ props.projectName }}</h1>
    <span>Pending: {{ pendingCount }}</span>
    <form @submit.prevent="addTask">
      <input v-model="newTask" type="text" />
      <button type="submit">Add</button>
    </form>
    <ul>
      <li v-for="task in tasks" :key="task.id">{{ task.title }}</li>
    </ul>
  </div>
</template>

<style scoped>
.container { max-width: 480px; }
</style>`;

describe('smart-name Part 3 corpus & bug fixes (B1-B6, §C, §D, §E)', () => {
  it('B1: detects exact Vue SFC as .vue with top-1 TaskList.vue and no Task.ts', () => {
    const res = analyzeClipboard(USER_VUE_SFC);
    expect(res.pushable).toBe(true);
    expect(res.language?.id).toBe('vue');
    expect(res.candidates[0]?.name).toBe('TaskList.vue');
    expect(res.candidates.some((c) => c.name === 'Task.ts')).toBe(false);
    expect(res.candidates.some((c) => c.name === 'Task.vue')).toBe(false);
  });

  it('B1: respects kebab-case sibling convention for Vue SFCs', () => {
    const res = analyzeClipboard(USER_VUE_SFC, {
      siblings: ['user-card.vue', 'nav-bar.vue', 'todo-item.vue'],
    });
    expect(res.language?.id).toBe('vue');
    expect(res.candidates[0]?.name).toBe('task-list.vue');
  });

  it('B1: detects Svelte, Astro, and MDX structurally', () => {
    const svelte = `<script>
  let items = ['a', 'b'];
</script>
{#each items as item}
  <div>{item}</div>
{/each}
<style>div { color: red; }</style>`;
    expect(analyzeClipboard(svelte).language?.id).toBe('svelte');

    const astro = `---
const title = "Hello Astro";
---
<main><h1>{title}</h1></main>`;
    expect(analyzeClipboard(astro).language?.id).toBe('astro');

    const mdx = `import { Callout } from './Callout';

# Getting Started

<Callout>Hello MDX</Callout>`;
    expect(analyzeClipboard(mdx).language?.id).toBe('mdx');
  });

  it('B2: keeps mixed markdown heading above fenced code symbols and skips README outside root/shape', () => {
    const mixed = `# Login flow notes

Here is how we refresh sessions safely:

\`\`\`dart
class TokenRefresher {
  Future<void> refresh() async {}
}
\`\`\`

Always rotate expired tokens immediately.`;

    const res = analyzeClipboard(mixed, { targetDir: '/ws/docs', workspacePath: '/ws' });
    expect(res.preprocess.documentShape).toBe('mixed');
    expect(res.language?.id).toBe('markdown');
    expect(res.candidates[0]?.name).toBe('login-flow-notes.md');
    expect(res.candidates.some((c) => c.name === 'README.md')).toBe(false);
  });

  it('B2: suggests README.md at workspace root when missing and matching project sections', () => {
    const readme = `# Demo App

## Installation
npm install

## Usage
npm start`;
    const res = analyzeClipboard(readme, {
      targetDir: '/ws',
      workspacePath: '/ws',
      siblings: ['package.json', 'src'],
    });
    expect(res.candidates[0]?.name).toBe('README.md');
  });

  it('B3: classifies single-line prose sentences as pushable content with clamped keyphrase name', () => {
    const sentence = 'Notes about the login flow and token refresh. We need to rotate secrets every thirty days.';
    const cls = classifyClipboardText(sentence);
    expect(cls.kind).toBe('content');

    const res = analyzeClipboard(sentence);
    expect(res.pushable).toBe(true);
    expect(res.autoFillName).not.toBeNull();
    expect(res.autoFillName!.length).toBeLessThanOrEqual(64);
    expect(res.candidates[0]?.name).toBe('login-flow-token-notes.md');
  });

  it('B4: infers JSON document names (users.json, manifest.json, en.json, openapi.yaml, k8s)', () => {
    expect(analyzeClipboard('{"users":[{"id":1,"name":"a"}],"total":1}').candidates[0]?.name).toBe('users.json');
    expect(analyzeClipboard('{"manifest_version":3,"name":"Ext","version":"1.0"}').candidates[0]?.name).toBe('manifest.json');
    expect(
      analyzeClipboard('{"auth.login":"Sign in","auth.logout":"Sign out","nav.home":"Home"}', {
        targetDir: '/ws/locales',
      }).candidates[0]?.name,
    ).toBe('en.json');
    expect(analyzeClipboard('openapi: 3.0.3\ninfo:\n  title: Demo\n').candidates[0]?.name).toBe('openapi.yaml');
    expect(analyzeClipboard('apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web-api\n').candidates[0]?.name).toBe('web-api-deployment.yaml');
  });

  it('B5: never misclassifies Dart class with Map<String,String> as tsx', () => {
    const dart = `class TokenStore {
  final Map<String, String> _m = {};
  void save(String k, String v) { _m[k] = v; }
}`;
    const res = analyzeClipboard(dart);
    expect(res.language?.id).not.toBe('tsx');
    expect(res.language?.id).not.toBe('jsx');
    expect(res.language?.id).toBe('dart');
    expect(res.candidates[0]?.name).toBe('token_store.dart');
  });

  it('§C/B6: learns leading _ prefix, respects mixed 50%, gates main.dart, and strips duplicate NestJS dot suffixes', () => {
    const dart = `class TokenStore {
  final Map<String, String> _m = {};
}`;
    const prefixed = analyzeClipboard(dart, {
      siblings: ['_user_repo.dart', '_auth_service.dart', '_http_client.dart', '_cache.dart'],
    });
    expect(prefixed.candidates[0]?.name).toBe('_token_store.dart');
    expect(prefixed.candidates[0]?.reasonCode).toBe('project-template');

    const mixed = analyzeClipboard(dart, {
      siblings: ['_user_repo.dart', 'auth_service.dart', '_http_client.dart', 'cache.dart'],
    });
    expect(mixed.candidates[0]?.name).toBe('token_store.dart');

    const dartMain = `import 'package:flutter/material.dart';
void main() => runApp(const App());`;
    const mainRes = analyzeClipboard(dartMain, {
      siblings: ['_user_repo.dart', '_auth_service.dart', '_http_client.dart', '_cache.dart'],
    });
    expect(mainRes.candidates[0]?.name).toBe('main.dart');

    const nestService = `export class OrderService {
  findAll(): string[] { return []; }
}`;
    const nestRes = analyzeClipboard(nestService, {
      siblings: ['user.service.ts', 'auth.service.ts', 'billing.service.ts'],
    });
    expect(nestRes.candidates[0]?.name).toBe('order.service.ts');
    expect(nestRes.candidates.some((c) => c.name === 'order-service.service.ts')).toBe(false);

    const mdRes = analyzeClipboard('# Release checklist\n\n- Tag v2', {
      siblings: ['01-alpha.md', '02-beta.md', '03-gamma.md'],
    });
    expect(mdRes.candidates[0]?.name).toBe('04-release-checklist.md');
  });

  it('§D: extracts repeated CamelCase topic terms from comments', () => {
    const code = `// TokenStore handles short-lived session entries
// Always clear TokenStore on logout
// Serialize TokenStore safely
// Share TokenStore across workers
// Metrics for TokenStore hits
const x = 1;
const y = 2;`;
    const res = analyzeClipboard(code);
    expect(res.topicTerms.some((t) => t.display.toLowerCase() === 'tokenstore')).toBe(true);
    expect(res.candidates.some((c) => /token[_-]?store/i.test(c.name))).toBe(true);
  });

  it('§E: preserves Bengali Unicode headings cleanly', () => {
    const bn = '# আমার বাংলা নোট\n\nএটি একটি পরীক্ষা।';
    const res = analyzeClipboard(bn);
    expect(res.language?.id).toBe('markdown');
    expect(res.candidates[0]?.name).toBe('আমার-বাংলা-নোট.md');
  });

  it('§G: standalone createEngine works without @monostudio/editor and never throws on random inputs', () => {
    const engine = createEngine();
    for (let i = 0; i < 200; i++) {
      let noise = '';
      for (let j = 0; j < 40; j++) {
        noise += String.fromCharCode(((i * 31 + j * 17) % 95) + 32);
      }
      expect(() => engine.analyzeSync({ text: noise })).not.toThrow();
    }
  });
});
