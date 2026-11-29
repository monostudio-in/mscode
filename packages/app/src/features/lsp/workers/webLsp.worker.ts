// packages/app/src/features/lsp/workers/webLsp.worker.ts
// Browser Web Worker entrypoint hosting WebLspEngine (HTML + CSS / SCSS / Less).

import { WebLspEngine, type JsonRpcMessage } from './webLspEngine';

const engine = new WebLspEngine({
  send: (msg: JsonRpcMessage) => {
    (self as unknown as Worker).postMessage(msg);
  },
});

self.addEventListener('message', (event: MessageEvent<JsonRpcMessage>) => {
  if (!event.data) return;
  engine.handleMessage(event.data);
});

// Signal worker ready so WorkerTransport can kick off LSP initialize immediately
(self as unknown as Worker).postMessage({ __workerReady: true });
