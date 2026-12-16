import { capacityReport } from './learn/capacity';
import type {
  CapacityReport,
  ReportProgress,
  SearchOptions,
  Slo,
} from './learn/capacity';
import type { Topology } from './sim/types';

/* The capacity search, off the main thread. One job at a time; a new start
   drops the one before it. Long slices, because nothing here has a frame to
   keep. It imports only the search, never the drawing layer. */

export type CapacityToWorker =
  | { type: 'start'; id: number; design: Topology; slo: Slo; opts?: SearchOptions }
  | { type: 'stop' };

export type CapacityFromWorker =
  | { type: 'progress'; id: number; progress: ReportProgress }
  | { type: 'done'; id: number; report: CapacityReport };

const SLICE_MS = 30;
const PROGRESS_EVERY_MS = 100;
let stopped = true;

const scope = self as unknown as {
  postMessage: (msg: CapacityFromWorker) => void;
  onmessage: ((e: MessageEvent<CapacityToWorker>) => void) | null;
};

scope.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === 'stop') {
    stopped = true;
    return;
  }
  const job = capacityReport(msg.design, msg.slo, msg.opts);
  stopped = false;
  let last = -Infinity;
  const slice = () => {
    if (stopped) return;
    const t0 = performance.now();
    for (;;) {
      const step = job.next();
      if (step.done) {
        stopped = true;
        scope.postMessage({ type: 'done', id: msg.id, report: step.value });
        return;
      }
      const now = performance.now();
      if (now - last >= PROGRESS_EVERY_MS) {
        last = now;
        scope.postMessage({ type: 'progress', id: msg.id, progress: step.value });
      }
      if (now - t0 >= SLICE_MS) break;
    }
    setTimeout(slice, 0);
  };
  setTimeout(slice, 0);
};
