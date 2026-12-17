import { useSyncExternalStore } from 'react';
import {
  ASSUMPTION_KEYS,
  ASSUMPTION_LIMITS,
  DEFAULT_ASSUMPTIONS,
  WORKLOADS,
  workloadOf,
  sanitizeCostInputs,
  sanitizePartial,
  type Assumptions,
  type CostInputs,
} from '../../sim/costInputs';

export { ASSUMPTION_LIMITS, DEFAULT_ASSUMPTIONS, WORKLOADS, workloadOf };
export type { Assumptions, CostInputs };

/* ------------------------------------------------------------------ *
 * What the cost is told that the simulation does not know.
 *
 * A bill counts things the engine has no model of: how big a response is,
 * how much a bucket holds, how many requests are reads. Leaving them out
 * would leave out most of what a CDN, a bucket or a stream costs; inventing
 * them quietly would be the number-dressed-as-measurement this project
 * refuses. So they are stated, in plain units, with a default the reader can
 * see and change, and any figure that used one says it is about.
 *
 * Two levels. One set applies to every part (Settings); a part can differ
 * (the inspector), because a CDN serving images and an API returning JSON in
 * the same design are not the same size. A part's own figure wins.
 *
 * Kept beside the sizes and outside NodeConfig: the engine never reads these.
 * They travel with a design's share link (see sim/costInputs.ts), and
 * opening one applies what it carries.
 * ------------------------------------------------------------------ */

interface State {
  assume: Assumptions;
  nodes: Record<string, Partial<Assumptions>>;
}

export const ASSUMPTIONS_KEY = 'headroom.costAssumptions.v1';

const fresh = (): State => ({ assume: { ...DEFAULT_ASSUMPTIONS }, nodes: {} });

function clean(raw: unknown): State {
  const out = fresh();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as { assume?: unknown; nodes?: unknown };
  // The first release stored the global figures flat. Read them as such.
  const flat = 'assume' in r || 'nodes' in r ? r.assume : raw;
  out.assume = { ...DEFAULT_ASSUMPTIONS, ...sanitizePartial(flat) };
  out.nodes = sanitizeCostInputs({ nodes: r.nodes })?.nodes ?? {};
  return out;
}

function load(): State {
  try {
    const raw = localStorage.getItem(ASSUMPTIONS_KEY);
    return clean(raw ? JSON.parse(raw) : null);
  } catch {
    return fresh();
  }
}

let current: State = load();
const listeners = new Set<() => void>();

function commit(next: State): void {
  current = next;
  try {
    localStorage.setItem(ASSUMPTIONS_KEY, JSON.stringify(current));
  } catch {
    // A remembered assumption is a convenience; never louder than that.
  }
  for (const l of listeners) l();
}

/** The figures that apply to every part. */
export function getAssumptions(): Assumptions {
  return current.assume;
}

/** The figures for one part: its own where it has set one, else the shared. */
export function assumptionsFor(nodeId: string): Assumptions {
  return { ...current.assume, ...current.nodes[nodeId] };
}

export function setAssumption<K extends keyof Assumptions>(
  key: K,
  value: number,
): void {
  const next = { ...current.assume, ...sanitizePartial({ [key]: value }) };
  if (next[key] === current.assume[key]) return;
  commit({ ...current, assume: next });
}

/** Take on the figures of a kind of traffic: the size of a request and the share of reads. */
export function applyWorkload(id: (typeof WORKLOADS)[number]['id']): void {
  const w = WORKLOADS.find((x) => x.id === id);
  if (!w) return;
  commit({
    ...current,
    assume: { ...current.assume, payloadKb: w.payloadKb, readShare: w.readShare },
  });
}

/** Set one figure for one part, or pass null to go back to the shared one. */
export function setNodeAssumption<K extends keyof Assumptions>(
  nodeId: string,
  key: K,
  value: number | null,
): void {
  const mine = { ...current.nodes[nodeId] };
  if (value === null) delete mine[key];
  else {
    const p = sanitizePartial({ [key]: value });
    if (p[key] === undefined) return;
    mine[key] = p[key];
  }
  const nodes = { ...current.nodes };
  if (Object.keys(mine).length === 0) delete nodes[nodeId];
  else nodes[nodeId] = mine;
  commit({ ...current, nodes });
}

/** Back to the defaults, for the reader and for tests. */
export function resetAssumptions(): void {
  current = fresh();
  try {
    localStorage.removeItem(ASSUMPTIONS_KEY);
  } catch {
    // As above.
  }
  for (const l of listeners) l();
}

/**
 * What differs from the defaults, for a design to carry, or undefined when
 * nothing does. Only the parts the design holds are kept.
 */
export function currentCostInputs(known?: ReadonlySet<string>): CostInputs | undefined {
  const assume: Partial<Assumptions> = {};
  for (const k of ASSUMPTION_KEYS) {
    if (current.assume[k] !== DEFAULT_ASSUMPTIONS[k]) assume[k] = current.assume[k];
  }
  return sanitizeCostInputs({ assume, nodes: current.nodes }, known);
}

/** Take on what an opened design carries: its shared figures and its parts'. */
export function applyCostInputs(inputs: CostInputs | undefined): void {
  if (!inputs) return;
  commit({
    assume: { ...DEFAULT_ASSUMPTIONS, ...inputs.assume },
    nodes: { ...current.nodes, ...inputs.nodes },
  });
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

const snapshotOf = () => current;

/** The shared figures, for a panel that shows them. */
export function useAssumptions(): Assumptions {
  return useSyncExternalStore(subscribe, getAssumptions, getAssumptions);
}

/** Everything, shared and per part, for what prices a design. */
export function useCostState(): State {
  return useSyncExternalStore(subscribe, snapshotOf, snapshotOf);
}
