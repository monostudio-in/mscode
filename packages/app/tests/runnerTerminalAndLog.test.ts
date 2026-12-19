import { describe, expect, test } from 'bun:test';
import { tokenizeOutputLogLine } from '../src/features/termis/components/output/utils/logTokensProvider';
import {
  applyModifiers,
  ctrlChar,
  encodeTerminalKeyEvent,
} from '../src/features/termis/components/terminal/core/terminalKeyEncoding';

describe('tokenizeOutputLogLine', () => {
  test('colors [Running] tag, command, and quoted path string', () => {
    const line = '[Running] node "/storage/emulated/0/Ay/game9/dbg.js"';
    const tokens = tokenizeOutputLogLine(line);
    const slice = (t: (typeof tokens)[number]) =>
      line.slice(t.startColumn - 1, t.endColumn - 1);

    expect(tokens.find((t) => slice(t) === '[Running]')?.type).toBe('keyword');
    expect(tokens.find((t) => slice(t) === 'node')?.type).toBe('function');
    expect(
      tokens.find((t) => slice(t) === '"/storage/emulated/0/Ay/game9/dbg.js"')?.type,
    ).toBe('string');
  });

  test('colors [Done] exit code=0, numbers, and = operator', () => {
    const line = '[Done] exited with code=0 in 0.848 seconds';
    const tokens = tokenizeOutputLogLine(line);
    const slice = (t: (typeof tokens)[number]) =>
      line.slice(t.startColumn - 1, t.endColumn - 1);

    expect(tokens.find((t) => slice(t) === '[Done]')?.type).toBe('type');
    expect(tokens.find((t) => slice(t) === '=')?.type).toBe('operator');
    expect(tokens.find((t) => slice(t) === '0')?.type).toBe('number');
    expect(tokens.find((t) => slice(t) === '0.848')?.type).toBe('number');
  });

  test('colors [Done] with non-zero code as invalid/error', () => {
    const line = '[Done] exited with code=1 in 0.120 seconds';
    const tokens = tokenizeOutputLogLine(line);
    const slice = (t: (typeof tokens)[number]) =>
      line.slice(t.startColumn - 1, t.endColumn - 1);

    expect(tokens.find((t) => slice(t) === '[Done]')?.type).toBe('invalid');
    expect(tokens.find((t) => slice(t) === '1')?.type).toBe('number');
  });

  test('keeps normal program stdout completely uncolored', () => {
    expect(tokenizeOutputLogLine('Processing checkout for: Sourav')).toEqual([]);
    expect(
      tokenizeOutputLogLine(
        "Final Customer State: { name: 'Sourav', cartTotal: 1350, isDiscountApplied: true }",
      ),
    ).toEqual([]);
  });
});

describe('terminalKeyEncoding', () => {
  test('encodes Ctrl+C and Ctrl+X to exact C0 control bytes', () => {
    expect(ctrlChar('c')).toBe('\x03');
    expect(ctrlChar('X')).toBe('\x18');
    expect(encodeTerminalKeyEvent({ type: 'keydown', key: 'c', ctrlKey: true })).toBe('\x03');
    expect(encodeTerminalKeyEvent({ type: 'keydown', key: 'x', ctrlKey: true })).toBe('\x18');
  });

  test('handles Android WebView Unidentified key with code or keyCode', () => {
    expect(
      encodeTerminalKeyEvent({ type: 'keydown', key: 'Unidentified', code: 'KeyC', ctrlKey: true }),
    ).toBe('\x03');
    expect(
      encodeTerminalKeyEvent({ type: 'keydown', key: 'Unidentified', keyCode: 88, ctrlKey: true }),
    ).toBe('\x18');
  });

  test('handles Alt prefix and Ctrl+Alt combinations', () => {
    expect(encodeTerminalKeyEvent({ type: 'keydown', key: 'x', altKey: true })).toBe('\x1bx');
    expect(encodeTerminalKeyEvent({ type: 'keydown', key: 'c', ctrlKey: true, altKey: true })).toBe(
      '\x1b\x03',
    );
    expect(applyModifiers('d', true, true)).toBe('\x1b\x04');
  });

  test('handles sticky modifiers even when Android IME sets isComposing', () => {
    expect(
      encodeTerminalKeyEvent(
        { type: 'keydown', key: 'c', isComposing: true },
        { forceCtrl: true },
      ),
    ).toBe('\x03');
    expect(
      encodeTerminalKeyEvent(
        { type: 'keydown', key: 'x', isComposing: true },
        { forceCtrl: true },
      ),
    ).toBe('\x18');
  });

  test('leaves Ctrl+Shift+C / Ctrl+Shift+V for clipboard copy/paste', () => {
    expect(
      encodeTerminalKeyEvent({ type: 'keydown', key: 'C', ctrlKey: true, shiftKey: true }),
    ).toBeNull();
    expect(
      encodeTerminalKeyEvent({ type: 'keydown', key: 'V', ctrlKey: true, shiftKey: true }),
    ).toBeNull();
  });
});
