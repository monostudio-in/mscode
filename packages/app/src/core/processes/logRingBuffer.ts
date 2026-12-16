// src/core/processes/logRingBuffer.ts
// Bounded per-process circular log ring buffer (default 2 MB / 5000 lines) with monotonic byte offsets.

import { maskSecretsInText } from './secretMasker';

export const DEFAULT_LOG_MAX_BYTES = 2 * 1024 * 1024;
export const DEFAULT_LOG_MAX_LINES = 5000;

interface LogEntry {
  text: string;
  bytes: number;
  startOffset: number;
  endOffset: number;
}

export interface LogSlice {
  chunk: string;
  nextOffset: number;
  truncated: boolean;
}

export class ProcessLogRingBuffer {
  private maxBytes: number;
  private maxLines: number;
  private entries: LogEntry[] = [];
  private totalBytes = 0;
  private headOffset = 0;
  private tailOffset = 0;
  private secretValues: string[] = [];

  constructor(
    maxBytes = DEFAULT_LOG_MAX_BYTES,
    maxLines = DEFAULT_LOG_MAX_LINES,
    secretValues: string[] = [],
  ) {
    this.maxBytes = Math.max(64 * 1024, maxBytes);
    this.maxLines = Math.max(100, maxLines);
    this.secretValues = secretValues;
  }

  setMaxBytes(bytes: number): void {
    this.maxBytes = Math.max(64 * 1024, bytes);
    this.trim();
  }

  setSecretValues(values: string[]): void {
    this.secretValues = values.filter((v) => typeof v === 'string' && v.length >= 6);
  }

  append(rawChunk: string): { offset: number; maskedChunk: string } {
    if (!rawChunk) {
      return { offset: this.tailOffset, maskedChunk: '' };
    }
    const masked = maskSecretsInText(rawChunk, this.secretValues);
    const lines = masked.match(/[^\n]*\n|[^\n]+/g) ?? [masked];

    for (const piece of lines) {
      const bytes = new TextEncoder().encode(piece).length;
      const startOffset = this.tailOffset;
      const endOffset = startOffset + bytes;
      this.entries.push({ text: piece, bytes, startOffset, endOffset });
      this.totalBytes += bytes;
      this.tailOffset = endOffset;
    }

    this.trim();
    return { offset: this.tailOffset, maskedChunk: masked };
  }

  private trim(): void {
    while (
      this.entries.length > 0 &&
      (this.totalBytes > this.maxBytes || this.entries.length > this.maxLines)
    ) {
      const removed = this.entries.shift()!;
      this.totalBytes -= removed.bytes;
      this.headOffset = removed.endOffset;
    }
    if (this.entries.length === 0) {
      this.headOffset = this.tailOffset;
    }
  }

  getSlice(sinceOffset = 0): LogSlice {
    const truncated = sinceOffset < this.headOffset;
    if (sinceOffset >= this.tailOffset || this.entries.length === 0) {
      return { chunk: '', nextOffset: this.tailOffset, truncated: false };
    }

    const parts: string[] = [];
    for (const entry of this.entries) {
      if (entry.endOffset > sinceOffset) {
        parts.push(entry.text);
      }
    }
    return {
      chunk: parts.join(''),
      nextOffset: this.tailOffset,
      truncated,
    };
  }

  getText(): string {
    return this.entries.map((e) => e.text).join('');
  }

  getTailLines(maxLines = 20): string[] {
    const text = this.getText();
    if (!text) return [];
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    if (lines.length > 0 && lines[lines.length - 1] === '') {
      lines.pop();
    }
    return lines.slice(-Math.max(1, maxLines));
  }

  getTailOffset(): number {
    return this.tailOffset;
  }

  clear(): void {
    this.entries = [];
    this.totalBytes = 0;
    this.headOffset = this.tailOffset;
  }
}
