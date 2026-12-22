# @monostudio/smart-name

Offline, zero-dependency TypeScript engine that classifies pasted text (filename vs. content), detects language and document structure, learns sibling naming templates, extracts topic terms, and produces ranked filename candidates.

## Install

```bash
npm install @monostudio/smart-name
```

## Usage

```ts
import { createEngine } from '@monostudio/smart-name';

const engine = createEngine();
const result = engine.analyzeSync({
  text: '<script setup lang="ts">\nconst count = ref(0)\n</script>\n<template><div /></template>',
  siblings: [],
});

console.log(result.language?.id, result.autoFillName, result.candidates);
```

Quick helper using the default engine:

```ts
import { analyzeClipboard } from '@monostudio/smart-name';

const analysis = analyzeClipboard('export function sum(a: number, b: number) { return a + b; }');
console.log(analysis.autoFillName);
```

CommonJS is also supported:

```js
const { createEngine } = require('@monostudio/smart-name');
```

## Host Injection

Pass custom host adapters to `createEngine(options)`:

- `catalog`: `LanguageCatalog` (defaults to built-in profile catalog)
- `listing`: `FileListing` (async sibling name listing for `analyze()`)
- `scheduler`: `Scheduler` (yield/clock hooks)
- `dict`: `DictLoader` (optional lazy dictionary loader hook)
- `stages`: toggle individual pipeline stages (`classify`, `preprocess`, `detect`, `symbols`, `topic`, `template`, `rules`, `rank`)

## License

MIT © Mono Studio

