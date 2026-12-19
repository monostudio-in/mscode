# @monostudio/smart-name

Offline ts engine that classifies pasted text (filename vs. content), detects language and document structure, learns sibling naming templates, extracts topic terms, and produces ranked filename candidates.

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

## Host Injection

Pass custom host adapters to `createEngine(options)`:

- `catalog`: `LanguageCatalog` (defaults to built-in profile catalog)
- `listing`: `FileListing` (async sibling name listing for `analyze()`)
- `scheduler`: `Scheduler` (yield/clock hooks)
- `dict`: `DictLoader` (optional lazy dictionary loader hook)
- `stages`: toggle individual pipeline stages (`classify`, `preprocess`, `detect`, `symbols`, `topic`, `template`, `rules`, `rank`)

## License & Publishing

Package name (`@monostudio/smart-name`) and `license` (`UNLICENSED`) are placeholders awaiting maintainer publish approval.
