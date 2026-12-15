// src/core/debug/dap/framing.ts
// Byte-exact DAP Content-Length framing encoder and streaming incremental parser.

import type { DapMessage } from './protocol';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');
const HEADER_DELIM = new Uint8Array([13, 10, 13, 10]); // \r\n\r\n

export function encodeDapMessage(message: DapMessage | Record<string, unknown>): Uint8Array {
  const json = JSON.stringify(message);
  const bodyBytes = encoder.encode(json);
  const headerBytes = encoder.encode(`Content-Length: ${bodyBytes.byteLength}\r\n\r\n`);
  const frame = new Uint8Array(headerBytes.byteLength + bodyBytes.byteLength);
  frame.set(headerBytes, 0);
  frame.set(bodyBytes, headerBytes.byteLength);
  return frame;
}

function findHeaderDelimiter(buf: Uint8Array): number {
  for (let i = 0; i <= buf.length - 4; i++) {
    if (
      buf[i] === HEADER_DELIM[0] &&
      buf[i + 1] === HEADER_DELIM[1] &&
      buf[i + 2] === HEADER_DELIM[2] &&
      buf[i + 3] === HEADER_DELIM[3]
    ) {
      return i;
    }
  }
  return -1;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

export class DapFrameParser {
  private buffer: Uint8Array = new Uint8Array(0);
  private contentLength: number | null = null;
  private readonly onMessage?: (msg: DapMessage) => void;
  private readonly onError?: (err: Error) => void;

  constructor(onMessage?: (msg: DapMessage) => void, onError?: (err: Error) => void) {
    this.onMessage = onMessage;
    this.onError = onError;
  }

  /**
   * Feeds a chunk (string or Uint8Array) and returns all complete DAP messages decoded so far,
   * while also invoking `onMessage` if supplied.
   */
  push(chunk: Uint8Array | ArrayBuffer | string): DapMessage[] {
    const bytes =
      typeof chunk === 'string'
        ? encoder.encode(chunk)
        : chunk instanceof Uint8Array
          ? chunk
          : new Uint8Array(chunk);

    this.buffer = concatBytes(this.buffer, bytes);
    const decoded: DapMessage[] = [];

    while (true) {
      if (this.contentLength === null) {
        const delimIdx = findHeaderDelimiter(this.buffer);
        if (delimIdx === -1) break;

        const headerText = decoder.decode(this.buffer.subarray(0, delimIdx));
        this.buffer = this.buffer.subarray(delimIdx + 4);

        const match = /content-length\s*:\s*(\d+)/i.exec(headerText);
        if (!match) {
          this.onError?.(new Error(`Malformed DAP header (missing Content-Length): ${headerText.slice(0, 120)}`));
          continue;
        }
        const len = Number.parseInt(match[1]!, 10);
        if (!Number.isFinite(len) || len < 0 || len > 64 * 1024 * 1024) {
          this.onError?.(new Error(`Invalid DAP Content-Length: ${match[1]}`));
          continue;
        }
        this.contentLength = len;
      }

      if (this.buffer.byteLength < this.contentLength) break;

      const bodySlice = this.buffer.subarray(0, this.contentLength);
      this.buffer = this.buffer.subarray(this.contentLength);
      this.contentLength = null;

      try {
        const msg = JSON.parse(decoder.decode(bodySlice)) as DapMessage;
        decoded.push(msg);
        this.onMessage?.(msg);
      } catch (err) {
        this.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }

    return decoded;
  }

  reset(): void {
    this.buffer = new Uint8Array(0);
    this.contentLength = null;
  }
}
