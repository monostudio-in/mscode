import { describe, expect, test } from 'bun:test';
import {
  clearUntitledLanguageDetectionLock,
  createInitialUntitledAutoDetectState,
  evaluateUntitledLanguageStep,
  findMatchingFilterIndexForFileName,
  isUntitledLanguageDetectionLocked,
  lockUntitledLanguageDetection,
  resolveSaveAsDefaults,
  SAVE_AS_FILTERS,
  unlockUntitledLanguageDetection,
  UNTITLED_AUTODETECT_MAX_CHARS,
} from '../src/features/editor/utils/untitledLanguageAutoDetect';
import { isUntitledPath } from '../src/core/services/fileSaveService';

describe('untitled live language auto-detection', () => {
  test('switches live from javascript to typescript and locks once confidence >= 90%', () => {
    let state = createInitialUntitledAutoDetectState();

    const step1 = evaluateUntitledLanguageStep('const x = 1', state, () => ({
      language: { id: 'javascript', confidence: 62 },
    }));
    expect(step1.nextLanguage).toBe('javascript');
    expect(step1.locked).toBe(false);
    state = step1.state;

    const step2 = evaluateUntitledLanguageStep('const x: number = 1', state, () => ({
      language: { id: 'typescript', confidence: 78 },
    }));
    expect(step2.nextLanguage).toBe('typescript');
    expect(step2.locked).toBe(false);
    state = step2.state;

    const step3 = evaluateUntitledLanguageStep(
      'interface User { id: number; name: string }\nconst u: User = { id: 1, name: "A" }',
      state,
      () => ({ language: { id: 'typescript', confidence: 94 } }),
    );
    expect(step3.nextLanguage).toBe('typescript');
    expect(step3.locked).toBe(true);
    state = step3.state;

    // Further typing does not trigger detection once locked
    let calledAfterLock = false;
    const step4 = evaluateUntitledLanguageStep('print("python")', state, () => {
      calledAfterLock = true;
      return { language: { id: 'python', confidence: 95 } };
    });
    expect(calledAfterLock).toBe(false);
    expect(step4.nextLanguage).toBeNull();
    expect(step4.locked).toBe(true);
  });

  test('locks once buffer reaches max character limit even below 90% confidence', () => {
    const longText = 'x'.repeat(UNTITLED_AUTODETECT_MAX_CHARS);
    const step = evaluateUntitledLanguageStep(longText, createInitialUntitledAutoDetectState(), () => ({
      language: { id: 'javascript', confidence: 55 },
    }));
    expect(step.nextLanguage).toBe('javascript');
    expect(step.locked).toBe(true);
  });

  test('stays unlocked when buffer is blank', () => {
    const step = evaluateUntitledLanguageStep('   ', createInitialUntitledAutoDetectState());
    expect(step.nextLanguage).toBeNull();
    expect(step.locked).toBe(false);
  });

  test('tracks manual lock/unlock per tab', () => {
    const tabId = 'untitled-test-lock';
    clearUntitledLanguageDetectionLock(tabId);
    expect(isUntitledLanguageDetectionLocked(tabId)).toBe(false);
    lockUntitledLanguageDetection(tabId);
    expect(isUntitledLanguageDetectionLocked(tabId)).toBe(true);
    unlockUntitledLanguageDetection(tabId);
    expect(isUntitledLanguageDetectionLocked(tabId)).toBe(false);
  });
});

describe('Save As smart extension & format matching', () => {
  test('pre-fills detected language extension and format index', () => {
    const ts = resolveSaveAsDefaults('Untitled-1', 'typescript');
    expect(ts.defaultName).toBe('Untitled-1.ts');
    expect(SAVE_AS_FILTERS[ts.defaultFilterIndex]?.label).toBe('TypeScript');

    const py = resolveSaveAsDefaults('Untitled-2', 'python');
    expect(py.defaultName).toBe('Untitled-2.py');
    expect(SAVE_AS_FILTERS[py.defaultFilterIndex]?.label).toBe('Python');

    const plain = resolveSaveAsDefaults('Untitled-3', 'plaintext');
    expect(plain.defaultName).toBe('Untitled-3');
    expect(SAVE_AS_FILTERS[plain.defaultFilterIndex]?.label).toBe('All Files');
  });

  test('matches typed extensions to format dropdown labels', () => {
    expect(SAVE_AS_FILTERS[findMatchingFilterIndexForFileName('script.py', SAVE_AS_FILTERS)]?.label).toBe('Python');
    expect(SAVE_AS_FILTERS[findMatchingFilterIndexForFileName('app.js', SAVE_AS_FILTERS)]?.label).toBe('JavaScript');
    expect(SAVE_AS_FILTERS[findMatchingFilterIndexForFileName('Main.java', SAVE_AS_FILTERS)]?.label).toBe('Java');
    expect(SAVE_AS_FILTERS[findMatchingFilterIndexForFileName('config.customext', SAVE_AS_FILTERS)]?.label).toBe('All Files');
    expect(findMatchingFilterIndexForFileName('noextension', SAVE_AS_FILTERS)).toBe(-1);
  });

  test('identifies untitled paths for Save As redirect on rename', () => {
    expect(isUntitledPath('untitled-1-1797680719395')).toBe(true);
    expect(isUntitledPath('/storage/emulated/0/app.ts')).toBe(false);
  });
});
