import { behaviourFor } from '../sim/behaviour';
import { PRESETS } from '../sim/presets';
import type { NodeKind } from '../sim/types';
import { KIND_NAME } from '../components/nodeVisuals';

/* ==========================================================================
   What a part can be wired to, said from evidence and not from opinion.

   The engine lets any part be wired to any other, so "can it connect" has two
   honest answers and no more:

     - what the shipped examples do: a pair of kinds that is wired somewhere in
       them is called "seen", and the examples that do it are named. That is a
       fact about the app, and it grows when an example is added.
     - what the engine does with the wire. Only the two cases measured in the
       simulator are called out, because each was run: a request sent to an
       autoscaler has nowhere to go and fails every time, and an autoscaler
       pointed at a part with no copies to add changes nothing.

   Everything else is "not seen in any example": allowed and it will run, but
   nobody has shown it makes sense, so the reader is told to check it is what
   they mean. No rule here claims more than that.
   ========================================================================== */

export type Fit = 'seen' | 'unseen' | 'breaks' | 'idle';

export interface Wiring {
  fit: Fit;
  /** One sentence, for a tooltip or a hint under the canvas. */
  why: string;
}

interface Seen {
  count: number;
  examples: string[];
}

let seenCache: Map<string, Seen> | null = null;

/** Pairs of kinds wired in the shipped examples, with how many and which. */
function seen(): Map<string, Seen> {
  if (seenCache) return seenCache;
  const out = new Map<string, Seen>();
  for (const p of PRESETS) {
    const kind = new Map(p.topology.nodes.map((n) => [n.id, n.kind]));
    const here = new Set<string>();
    for (const e of p.topology.edges) {
      const a = kind.get(e.from);
      const b = kind.get(e.to);
      if (a && b) here.add(`${a}>${b}`);
    }
    for (const key of here) {
      const s = out.get(key) ?? { count: 0, examples: [] };
      s.count += 1;
      if (s.examples.length < 2) s.examples.push(p.name);
      out.set(key, s);
    }
  }
  seenCache = out;
  return out;
}

const word = (k: NodeKind): string => KIND_NAME[k] ?? k;

/** What wiring one kind to another comes to. */
export function wiringBetween(from: NodeKind, to: NodeKind): Wiring {
  if (to === 'autoscaler')
    return {
      fit: 'breaks',
      why: `${word('autoscaler')} takes no requests: every one sent to it fails. Draw the line out of it, to the part it should resize.`,
    };
  if (to === 'cron')
    return {
      fit: 'breaks',
      why: `${word('cron')} takes no requests: every one sent to it fails. Draw the line out of it, to what it should start.`,
    };
  if (from === 'autoscaler') {
    return behaviourFor(to).scaleField !== undefined
      ? {
          fit: 'seen',
          why: `The autoscaler will resize ${word(to)}. The line carries no requests.`,
        }
      : {
          fit: 'idle',
          why: `${word(to)} has no copies for an autoscaler to add, so it would watch it and change nothing.`,
        };
  }
  const s = seen().get(`${from}>${to}`);
  if (s) {
    return {
      fit: 'seen',
      why: `${word(from)} to ${word(to)} is wired in ${s.count === 1 ? 'one example' : `${s.count} examples`}, such as "${s.examples.join('" and "')}".`,
    };
  }
  return {
    fit: 'unseen',
    why: `No example wires ${word(from)} to ${word(to)}. It will run, but check it is what you mean.`,
  };
}

/** The kinds this one is most often wired to, most often first. */
export function usuallySendsTo(kind: NodeKind, max = 4): NodeKind[] {
  return rank((key) => (key.split('>')[0] === kind ? key.split('>')[1] : null), max);
}

/** The kinds that most often send to this one, most often first. */
export function usuallyReceivesFrom(kind: NodeKind, max = 4): NodeKind[] {
  return rank((key) => (key.split('>')[1] === kind ? key.split('>')[0] : null), max);
}

function rank(other: (key: string) => string | null, max: number): NodeKind[] {
  return [...seen().entries()]
    .map(([key, s]) => ({ k: other(key) as NodeKind | null, n: s.count }))
    .filter((x): x is { k: NodeKind; n: number } => x.k !== null)
    .sort((a, b) => b.n - a.n || a.k.localeCompare(b.k))
    .slice(0, max)
    .map((x) => x.k);
}

/** How many shipped examples use a part of this kind at all. */
export function examplesUsing(kind: NodeKind): number {
  return PRESETS.filter((p) => p.topology.nodes.some((n) => n.kind === kind)).length;
}

export interface Candidate extends Wiring {
  /** In how many shipped examples this pair is wired. 0 when none. */
  count: number;
}

/**
 * How a candidate kind fits the open end of a part. For the Sends to end
 * (`out`) the part is the sender and the candidate receives; for the Fed by
 * end (`in`) the candidate is the sender.
 */
export function candidateFor(
  kind: NodeKind,
  end: 'in' | 'out',
  other: NodeKind,
): Candidate {
  const [from, to] = end === 'out' ? [kind, other] : [other, kind];
  const w = wiringBetween(from, to);
  return { ...w, count: seen().get(`${from}>${to}`)?.count ?? 0 };
}
