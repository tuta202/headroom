/* ------------------------------------------------------------------ *
 * What a cost is told that the simulation does not know.
 *
 * A bill counts things the engine has no model of: how big a response is,
 * how much a bucket holds, how many requests are reads. They are stated by the
 * reader, in plain units, and only ever multiplied into a price; the engine
 * never reads them. Like annotations they ride on the design but change no
 * metric, which is why the shape and its validator live here, engine-free,
 * where the share link, the wire format and the interface can all reach them.
 * ------------------------------------------------------------------ */

export interface Assumptions {
  /** Average size of what one request carries, in KB. */
  payloadKb: number;
  /** Data held by a store (bucket, table), in GB. */
  storedGb: number;
  /** Share of requests to a store that are reads, 0..1. */
  readShare: number;
  /** Length of one job a transcoder runs, in minutes of media. */
  jobMinutes: number;
}

export const ASSUMPTION_KEYS = [
  'payloadKb',
  'storedGb',
  'readShare',
  'jobMinutes',
] as const satisfies readonly (keyof Assumptions)[];

export const DEFAULT_ASSUMPTIONS: Readonly<Assumptions> = {
  payloadKb: 50,
  storedGb: 100,
  readShare: 0.8,
  jobMinutes: 5,
};

/**
 * Starting points for the two figures that move a bill most, by the kind of
 * traffic. They are round figures chosen for teaching, not measurements: a real
 * service knows its own, and the fields stay editable.
 */
export const WORKLOADS = [
  { id: 'api', label: 'API (JSON)', payloadKb: 5, readShare: 0.8 },
  { id: 'page', label: 'Web page', payloadKb: 500, readShare: 0.95 },
  { id: 'media', label: 'Images and downloads', payloadKb: 2_000, readShare: 0.98 },
  { id: 'files', label: 'Large files', payloadKb: 5_000, readShare: 0.9 },
] as const satisfies readonly (Pick<Assumptions, 'payloadKb' | 'readShare'> & {
  id: string;
  label: string;
})[];

export type WorkloadId = (typeof WORKLOADS)[number]['id'];

/** The workload whose figures these are, or undefined for any other. */
export function workloadOf(
  a: Pick<Assumptions, 'payloadKb' | 'readShare'>,
): WorkloadId | undefined {
  return WORKLOADS.find(
    (w) => w.payloadKb === a.payloadKb && w.readShare === a.readShare,
  )?.id;
}

/** The widest each can be set, so a typo cannot price a design at a billion. */
export const ASSUMPTION_LIMITS: Readonly<
  Record<keyof Assumptions, { min: number; max: number }>
> = {
  payloadKb: { min: 0.1, max: 100_000 },
  storedGb: { min: 0, max: 10_000_000 },
  readShare: { min: 0, max: 1 },
  jobMinutes: { min: 0.1, max: 10_000 },
};

/**
 * What a design carries: the figures it is priced with everywhere, and the
 * ones that differ for a single part, by node id. Only what differs from the
 * defaults is kept, so a design that says nothing carries nothing.
 */
export interface CostInputs {
  assume?: Partial<Assumptions>;
  nodes?: Record<string, Partial<Assumptions>>;
}

const clamp = (k: keyof Assumptions, v: number) =>
  Math.min(ASSUMPTION_LIMITS[k].max, Math.max(ASSUMPTION_LIMITS[k].min, v));

/** A partial set of assumptions from untrusted input: known keys, finite, in range. */
export function sanitizePartial(raw: unknown): Partial<Assumptions> {
  const out: Partial<Assumptions> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of ASSUMPTION_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = clamp(k, v);
  }
  return out;
}

const MAX_NODE_ENTRIES = 1000;

/**
 * Cost inputs from untrusted input, or undefined when there is nothing left.
 * `known` is the ids the design holds; an entry for any other is dropped, as
 * it would price nothing.
 */
export function sanitizeCostInputs(
  raw: unknown,
  known?: ReadonlySet<string>,
): CostInputs | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as { assume?: unknown; nodes?: unknown };
  const assume = sanitizePartial(r.assume);
  const nodes: Record<string, Partial<Assumptions>> = {};
  if (r.nodes && typeof r.nodes === 'object' && !Array.isArray(r.nodes)) {
    let n = 0;
    for (const [id, v] of Object.entries(r.nodes as Record<string, unknown>)) {
      if (++n > MAX_NODE_ENTRIES) break;
      if (known && !known.has(id)) continue;
      const p = sanitizePartial(v);
      if (Object.keys(p).length > 0) nodes[id.slice(0, 120)] = p;
    }
  }
  const out: CostInputs = {};
  if (Object.keys(assume).length > 0) out.assume = assume;
  if (Object.keys(nodes).length > 0) out.nodes = nodes;
  return out.assume || out.nodes ? out : undefined;
}
