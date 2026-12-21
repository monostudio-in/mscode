// packages/app/src/features/explorerVisualizer/vizLayoutWorker.ts
// Off-main-thread layout computation worker transferring Float32Array buffers zero-copy.

import { computeVizLayout } from './vizHelpers';
import type { VizLayoutConfig, VizLayoutInputNode } from './types';

interface WorkerRequest {
  reqId: number;
  nodes: VizLayoutInputNode[];
  rootIndex: number;
  config: VizLayoutConfig;
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const { reqId, nodes, rootIndex, config } = event.data;
  const result = computeVizLayout(nodes, rootIndex, config);
  const transfers: Transferable[] = [
    result.xs.buffer,
    result.ys.buffer,
    result.ws.buffer,
    result.hs.buffer,
  ];
  if (result.arcs) {
    transfers.push(result.arcs.buffer);
  }
  (self as unknown as Worker).postMessage({ reqId, result }, transfers);
};
