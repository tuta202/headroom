import { fleetSize } from '../content/vendors/cost';
import type { NodeKind, SimNode, Topology } from '../sim/types';
import { findLimit, type Limit, type SearchOptions, type Slo } from './capacity';

/* ==========================================================================
   What it buys to add to the part that holds a design back.

   A limit says how much a design bears; the next question is what to change.
   This takes the part named as the one that gave out, gives it more copies of
   itself, and plays the design again at rising load. The new limit is
   measured, the same way the first one was; nothing is read off a formula.

   WHAT "MORE" MEANS. Only a part with a count of copies can be given more of
   them: machines, shards, replicas. Its count is doubled (a replica set gets
   one more replica, because doubling a handful of replicas says more than a
   change the reader would make). A part with no count (a queue, a client, a
   limiter) has nothing to raise here, and is reported as such rather than
   given a number.

   The price is worked out by the caller, who knows the vendor; this module
   knows only the design.
   ========================================================================== */

export interface Raise {
  nodeId: string;
  label: string;
  /** The change, in words: "2 instances to 4". */
  what: string;
  /** The design with the change made. */
  design: Topology;
}

const FLEET_KINDS: ReadonlySet<NodeKind> = new Set([
  'service',
  'worker',
  'db',
  'cache',
  'lb',
  'cdn',
]);

const noun = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;

/** The same design with one part given more copies, or null when it has none to give. */
export function raiseFleet(design: Topology, nodeId: string): Raise | null {
  const node = design.nodes.find((n) => n.id === nodeId);
  if (!node) return null;
  const from = fleetSize(node.kind, node.config);
  let what: string;
  let config: SimNode['config'];
  if (FLEET_KINDS.has(node.kind)) {
    const to = from * 2;
    config = { ...node.config, instances: to };
    what = `${noun(from, 'instance')} to ${to}`;
  } else if (node.kind === 'shard') {
    const to = from * 2;
    config = { ...node.config, shardCount: to };
    what = `${noun(from, 'shard')} to ${to}`;
  } else if (node.kind === 'replica') {
    const replicas = from - 1;
    config = { ...node.config, replicaCount: replicas + 1 };
    what = `${noun(replicas, 'replica')} to ${replicas + 1}`;
  } else {
    return null;
  }
  return {
    nodeId,
    label: node.label,
    what,
    design: {
      ...design,
      nodes: design.nodes.map((n) => (n.id === nodeId ? { ...n, config } : n)),
    },
  };
}

/** The limit of the design with the change made, found the way the first was. */
export function* limitAfter(
  raise: Raise,
  slo: Slo,
  opts: SearchOptions = {},
): Generator<void, Limit, void> {
  return yield* findLimit(raise.design, slo, opts);
}

/** What was measured, and what it cost, as plain data a document can hold. */
export interface RaiseResult {
  nodeId: string;
  label: string;
  what: string;
  before: Limit;
  after: Limit;
  /** Extra dollars a month at the load offered now, or null with no price. */
  extraPerMonth: number | null;
  /** The part that gives out next, in words, or null when none did. */
  next: string | null;
  nextNodeId: string | null;
}

/** Extra dollars a month for each extra 1,000 rps the change bought, or null when it bought none. */
export function perExtraThousand(r: RaiseResult): number | null {
  if (r.extraPerMonth === null) return null;
  const gained = r.after.rps - r.before.rps;
  if (!(gained > 0)) return null;
  return r.extraPerMonth / (gained / 1000);
}
