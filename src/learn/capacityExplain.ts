import type { SimNode, Topology } from '../sim/types';
import { withLoad } from '../sim/judge';
import { findBottleneck } from './bottleneck';
import type { Limit } from './capacity';

/* ==========================================================================
   Which part held a design back at the load where it missed.

   Read with the same rules as "Find the problem", from the system as it stood
   at that load. Done here and not in the search because it needs the drawing
   layer, which the worker the search runs in does not have.

   Two things differ from asking the canvas. A fault the search injected to
   take a zone down is not the answer ("you crashed it" is true and tells the
   reader nothing), so injected faults are set aside and what is named is what
   gave out among the parts that were left. And "nothing is struggling" is not
   a finding when the load has just missed the objective; it means latency
   crossed the line before any part filled, which is worth saying that way.
   ========================================================================== */

export interface Explanation {
  /** The part to show, when there is one. */
  nodeId: string | null;
  text: string;
}

const labelOf = (nodes: readonly SimNode[], id: string): string =>
  nodes.find((n) => n.id === id)?.label ?? id;

export function explain(design: Topology, limit: Limit): Explanation | null {
  const at = limit.failedAt;
  if (!at) return null;
  const survivors = { ...at.snapshot, activeFailures: [] };
  const verdict = findBottleneck(withLoad(design, at.rps), survivors);
  switch (verdict.kind) {
    case 'problem':
      return { nodeId: verdict.nodeId, text: verdict.text };
    case 'on-purpose':
      return { nodeId: verdict.nodeId, text: verdict.text };
    case 'healthy':
      return verdict.nodeId
        ? {
            nodeId: verdict.nodeId,
            text: `No part was full yet, but the objective was missed. The busiest was ${labelOf(design.nodes, verdict.nodeId)}.`,
          }
        : { nodeId: null, text: 'No part was full yet, but the objective was missed.' };
    case 'idle':
      return null;
  }
}
