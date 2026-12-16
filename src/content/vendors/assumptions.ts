import { useSyncExternalStore } from 'react';

/* ------------------------------------------------------------------ *
 * What the cost is told that the simulation does not know.
 *
 * A bill counts things the engine has no model of: how big a response is,
 * how much a bucket holds, how many requests are reads. Leaving them out
 * would leave out most of what a CDN, a bucket or a stream costs; inventing
 * them quietly would be the number-dressed-as-measurement this project
 * refuses. So they are stated, here, in plain units, with a default the
 * reader can see and change, and any figure that used one says it is about.
 *
 * Kept beside the sizes and, like them, outside NodeConfig: the engine never
 * reads these. They are only ever multiplied into a price.
 * ------------------------------------------------------------------ */

export interface Assumptions {
  /** Average size of what one request carries, in KB. */
  payloadKb: number;
  /** Data held by each store (bucket, table), in GB. */
  storedGb: number;
  /** Share of requests to a store that are reads, 0..1. */
  readShare: number;
}

export const DEFAULT_ASSUMPTIONS: Readonly<Assumptions> = {
  payloadKb: 50,
  storedGb: 100,
  readShare: 0.8,
};

/** The widest each can be set, so a typo cannot price a design at a billion. */
export const ASSUMPTION_LIMITS: Readonly<
  Record<keyof Assumptions, { min: number; max: number }>
> = {
  payloadKb: { min: 0.1, max: 100_000 },
  storedGb: { min: 0, max: 10_000_000 },
  readShare: { min: 0, max: 1 },
};

export const ASSUMPTIONS_KEY = 'headroom.costAssumptions.v1';

function clean(raw: unknown): Assumptions {
  const out: Assumptions = { ...DEFAULT_ASSUMPTIONS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of Object.keys(DEFAULT_ASSUMPTIONS) as (keyof Assumptions)[]) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'number' && Number.isFinite(v)) {
      const { min, max } = ASSUMPTION_LIMITS[k];
      out[k] = Math.min(max, Math.max(min, v));
    }
  }
  return out;
}

function load(): Assumptions {
  try {
    const raw = localStorage.getItem(ASSUMPTIONS_KEY);
    return clean(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_ASSUMPTIONS };
  }
}

let current: Assumptions = load();
const listeners = new Set<() => void>();

export function getAssumptions(): Assumptions {
  return current;
}

export function setAssumption<K extends keyof Assumptions>(
  key: K,
  value: number,
): void {
  const next = clean({ ...current, [key]: value });
  if (next[key] === current[key]) return;
  current = next;
  try {
    localStorage.setItem(ASSUMPTIONS_KEY, JSON.stringify(current));
  } catch {
    // A remembered assumption is a convenience; never louder than that.
  }
  for (const l of listeners) l();
}

/** Back to the defaults, for the reader and for tests. */
export function resetAssumptions(): void {
  current = { ...DEFAULT_ASSUMPTIONS };
  try {
    localStorage.removeItem(ASSUMPTIONS_KEY);
  } catch {
    // As above.
  }
  for (const l of listeners) l();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useAssumptions(): Assumptions {
  return useSyncExternalStore(subscribe, getAssumptions, getAssumptions);
}
