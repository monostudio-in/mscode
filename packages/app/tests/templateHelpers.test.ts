import { describe, expect, it } from 'bun:test';
import {
  appendLogLine,
  filterTemplates,
  formatExtensionKey,
  normalizeRemoteCatalog,
  parseExtensionIdentifier,
  resolveProjectFolderPath,
  suggestNextProjectName,
  validateProjectName,
} from '../src/features/templates/templateHelpers';
import type { TemplateDefinition } from '../src/features/templates/types';

describe('templateHelpers: validateProjectName', () => {
  it('accepts valid names', () => {
    expect(validateProjectName('html_1').valid).toBe(true);
    expect(validateProjectName('my-app.v2').valid).toBe(true);
    expect(validateProjectName('App123').valid).toBe(true);
  });

  it('rejects empty, leading dot, too long, invalid chars, and reserved names', () => {
    expect(validateProjectName('   ').reason).toBe('empty');
    expect(validateProjectName('.hidden').reason).toBe('leading-dot');
    expect(validateProjectName('a'.repeat(65)).reason).toBe('too-long');
    expect(validateProjectName('bad name!').reason).toBe('invalid-chars');
    expect(validateProjectName('node_modules').reason).toBe('reserved');
    expect(validateProjectName('CON').reason).toBe('reserved');
  });

  it('detects case-insensitive folder collisions', () => {
    expect(validateProjectName('HTML_1', ['html_1', 'js_1']).reason).toBe('exists');
    expect(validateProjectName('html_2', ['html_1']).valid).toBe(true);
  });
});

describe('templateHelpers: suggestNextProjectName', () => {
  it('picks the next free suffix ignoring case', () => {
    expect(suggestNextProjectName('html', [])).toBe('html_1');
    expect(suggestNextProjectName('html', ['html_1', 'HTML_2'])).toBe('html_3');
    expect(suggestNextProjectName('html', ['html_1', 'html_3'])).toBe('html_2');
  });
});

describe('templateHelpers: resolveProjectFolderPath', () => {
  it('uses category subfolder inside MS Projects when no custom folder is picked', () => {
    const res = resolveProjectFolderPath('/data/projects', null, 'web', 'html_1');
    expect(res.parentDir).toBe('/data/projects/web');
    expect(res.fullPath).toBe('/data/projects/web/html_1');
    expect(res.displayPath).toBe('MS Projects/web/html_1');
  });

  it('places project directly inside custom folder without category subfolder', () => {
    const res = resolveProjectFolderPath('/data/projects', '/storage/emulated/0/Code/', 'web', 'html_1');
    expect(res.parentDir).toBe('/storage/emulated/0/Code');
    expect(res.fullPath).toBe('/storage/emulated/0/Code/html_1');
    expect(res.displayPath).toBe('/storage/emulated/0/Code/html_1');
  });
});

describe('templateHelpers: filterTemplates', () => {
  const list: TemplateDefinition[] = [
    {
      id: 'html',
      category: 'web',
      order: 2,
      title: { en: 'HTML / CSS / JS' },
      tags: ['frontend'],
      runtimes: { recommended: 'alpine', supported: ['alpine'] },
      extensions: [{ publisher: 'sou6900', id: 'liveserver', name: 'Live Server' }],
      files: { source: 'bundled', bundledFiles: [] },
      mainFile: 'index.html',
      namePrefix: 'html',
      estimate: { sizeMB: 0.1, minutes: 1, needsNetwork: false },
    },
    {
      id: 'vanilla-js',
      category: 'scripting',
      order: 1,
      title: { en: 'Vanilla JavaScript' },
      tags: ['node'],
      runtimes: { recommended: 'alpine', supported: ['alpine'] },
      extensions: [{ publisher: 'sou6900', id: 'code-runner', name: 'Code Runner' }],
      files: { source: 'bundled', bundledFiles: [] },
      mainFile: 'main.js',
      namePrefix: 'js',
      estimate: { sizeMB: 0.1, minutes: 1, needsNetwork: false },
    },
  ];

  it('filters by category and orders by order field', () => {
    expect(filterTemplates(list, 'all', '').map((t) => t.id)).toEqual(['vanilla-js', 'html']);
    expect(filterTemplates(list, 'web', '').map((t) => t.id)).toEqual(['html']);
  });

  it('matches query against title, tags, and extension names', () => {
    expect(filterTemplates(list, 'all', 'live server').map((t) => t.id)).toEqual(['html']);
    expect(filterTemplates(list, 'all', 'node').map((t) => t.id)).toEqual(['vanilla-js']);
  });
});

describe('templateHelpers: extension IDs, catalog normalization, logs', () => {
  it('parses and formats publisher.id identifiers cleanly', () => {
    expect(parseExtensionIdentifier('sou6900.language-support.python')).toEqual({
      publisher: 'sou6900',
      id: 'language-support.python',
    });
    expect(parseExtensionIdentifier('liveserver')).toEqual({ id: 'liveserver' });
    expect(formatExtensionKey({ publisher: 'sou6900', id: 'liveserver' })).toBe('sou6900.liveserver');
    expect(formatExtensionKey({ publisher: 'sou6900', id: 'sou6900.liveserver' })).toBe('sou6900.liveserver');
  });

  it('validates remote catalog entries and caps log ring buffer', () => {
    const normalized = normalizeRemoteCatalog({
      version: '2.0.0',
      templates: [
        { id: 'bad' },
        {
          id: 'ok',
          category: 'web',
          order: 1,
          title: 'OK',
          tags: [],
          runtimes: { recommended: 'alpine', supported: ['alpine'] },
          extensions: [],
          files: { source: 'zip', urls: [] },
          mainFile: 'index.html',
          namePrefix: 'ok',
          estimate: { sizeMB: 1, minutes: 1, needsNetwork: true },
        },
      ],
    });
    expect(normalized?.templates.length).toBe(1);
    expect(normalized?.templates[0]?.id).toBe('ok');

    let logs: string[] = [];
    for (let i = 1; i <= 9; i++) {
      logs = appendLogLine(logs, `line ${i}`, 6);
    }
    expect(logs).toEqual(['line 4', 'line 5', 'line 6', 'line 7', 'line 8', 'line 9']);
  });
});
