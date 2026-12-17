import { behaviourFor } from '../sim/behaviour';
import { defaultConfig, makeNode } from '../sim/presets';
import type { NodeKind, SimEdge, SimNode, Topology } from '../sim/types';
import { fleetSize } from '../content/vendors/cost';

/* ==========================================================================
   Recipes: how to wire the common patterns, and a way to have it done.

   A newcomer does not know that an autoscaler is joined to the thing it
   resizes by a line that carries no requests, or that read replicas are one
   part set to a number of copies, or that a cache goes between a server and
   the database it spares. Each recipe says what to place, which lines to
   draw, and which setting to look at, and `apply` makes the same change on
   the reader's own design.

   `apply` is pure: it returns a new topology and never edits the one it is
   given. It adds to what is there rather than replacing it, keeps the
   configuration of every part it did not create, puts new parts in free
   space, and refuses, with a reason, when there is nothing to attach to.
   Tests play each result in the simulator and hold it to what the recipe
   claims (learn/recipes.test.ts), so a recipe cannot say something the
   engine does not do.
   ========================================================================== */

export type RecipeId =
  | 'autoscaling'
  | 'read-replica'
  | 'cache-aside'
  | 'queue-worker'
  | 'rate-limiter'
  | 'cdn'
  | 'two-zones'
  | 'circuit-breaker';

export interface Applied {
  ok: true;
  topology: Topology;
  /** The parts that were added or changed, to select on the canvas. */
  added: string[];
  /** What was done, in a sentence. */
  message: string;
}

export interface Refusal {
  ok: false;
  reason: string;
}

export interface Recipe {
  id: RecipeId;
  title: string;
  /** What it gets you, in one line. */
  goal: string;
  /** When to reach for it. */
  useWhen: string;
  /** What has to be on the canvas for "Build it for me" to have somewhere to attach. */
  needs: string;
  /** The steps by hand: which part, which line, which setting. */
  steps: readonly string[];
  /** What to look at once it is running. */
  watch: string;
  /** What it does not fix, so nobody expects it to. */
  limits: string;
  /** The names of the example that shows it finished. */
  example?: string;
  apply(t: Topology, selected: readonly string[]): Applied | Refusal;
}

/** How a line is drawn, said once so every recipe says it the same way. */
const DRAW = 'Drag from the dot on the right edge of one part onto the next';

const NODE_W = 184;
const NODE_H = 88;
const GAP = 40;

const byId = (t: Topology, id: string): SimNode | undefined =>
  t.nodes.find((n) => n.id === id);

/** Edges that carry requests: a control edge is a supervisory line. */
const isControl = (t: Topology, e: SimEdge): boolean =>
  e.control === true ||
  behaviourFor(byId(t, e.from)?.kind ?? 'client').controlsTarget === true;

const requestEdges = (t: Topology): SimEdge[] =>
  t.edges.filter((e) => !isControl(t, e));

/** The selected part of one of these kinds, or else the first on the canvas. */
function pick(
  t: Topology,
  selected: readonly string[],
  kinds: readonly NodeKind[],
): SimNode | undefined {
  for (const id of selected) {
    const n = byId(t, id);
    if (n && kinds.includes(n.kind)) return n;
  }
  return t.nodes.find((n) => kinds.includes(n.kind));
}

/** The nearest spot to (x, y) where a new part overlaps nothing. */
function freeSpot(
  t: Topology,
  x: number,
  y: number,
  taken: readonly { x: number; y: number }[] = [],
): { x: number; y: number } {
  const all = [...t.nodes, ...taken];
  // Notes and sections are on the canvas too, and a part dropped on a note hides
  // what it says. A note's height is not stored, so it is estimated from its text.
  const boxes = (t.annotations ?? []).map((a) =>
    a.kind === 'section'
      ? { x: a.x, y: a.y, w: a.width, h: a.height }
      : {
          x: a.x,
          y: a.y,
          w: a.width,
          h: 32 + Math.ceil((a.text.length * 8) / Math.max(120, a.width)) * 24,
        },
  );
  const clash = (px: number, py: number) =>
    all.some(
      (n) =>
        Math.abs(n.x - px) < NODE_W + GAP / 2 && Math.abs(n.y - py) < NODE_H + GAP / 2,
    ) ||
    boxes.some(
      (b) => px < b.x + b.w && px + NODE_W > b.x && py < b.y + b.h && py + NODE_H > b.y,
    );
  const step = NODE_H + GAP;
  for (let ring = 0; ring < 12; ring++) {
    const offsets = ring === 0 ? [0] : [ring * step, -ring * step];
    for (const dy of offsets) {
      for (const dx of [0, NODE_W + GAP, -(NODE_W + GAP)]) {
        const px = Math.max(0, x + dx);
        const py = Math.max(0, y + dy);
        if (!clash(px, py)) return { x: px, y: py };
      }
    }
  }
  return { x, y: y + 13 * step };
}

const edge = (from: string, to: string, weight = 1, control = false): SimEdge => ({
  id: `${from}->${to}`,
  from,
  to,
  weight,
  ...(control ? { control: true } : {}),
});

const taken = (t: Topology, extra: readonly SimNode[] = []): Set<string> =>
  new Set([...t.nodes, ...extra].map((n) => n.id));

function make(
  t: Topology,
  kind: NodeKind,
  x: number,
  y: number,
  label: string,
  patch: Partial<SimNode['config']> = {},
  extra: readonly SimNode[] = [],
): SimNode {
  const n = makeNode(kind, x, y, label, taken(t, extra));
  n.config = { ...n.config, ...patch };
  return n;
}

const withParts = (
  t: Topology,
  nodes: readonly SimNode[],
  edges: readonly SimEdge[],
  drop: readonly string[] = [],
): Topology => ({
  ...t,
  nodes: [...t.nodes, ...nodes],
  edges: [...t.edges.filter((e) => !drop.includes(e.id)), ...edges].filter(
    (e, i, all) => all.findIndex((o) => o.id === e.id) === i,
  ),
});

const STORES: readonly NodeKind[] = ['db', 'replica', 'shard'];

interface Link {
  edge: SimEdge;
  from: SimNode;
  to: SimNode;
}

/**
 * Every line from a part into a store, the selected part's own first. A recipe
 * takes the first one its own rule allows, and says so when there are lines but
 * none it may use.
 */
function storeLinks(t: Topology, selected: readonly string[]): Link[] {
  const found = (e: SimEdge): Link | undefined => {
    const from = byId(t, e.from);
    const to = byId(t, e.to);
    return from && to && STORES.includes(to.kind) ? { edge: e, from, to } : undefined;
  };
  const edges = requestEdges(t);
  const mine = edges.filter(
    (e) => selected.includes(e.from) || selected.includes(e.to),
  );
  return [...mine, ...edges.filter((e) => !mine.includes(e))]
    .map(found)
    .filter((l): l is Link => l !== undefined);
}

const hasEdge = (t: Topology, test: (e: SimEdge) => boolean): boolean =>
  requestEdges(t).some(test);

const refuse = (reason: string): Refusal => ({ ok: false, reason });

/** Put a part on an edge: from -> mid -> to, keeping the edge's weight on the first leg. */
function splice(
  t: Topology,
  e: SimEdge,
  mid: SimNode,
  from: SimNode,
  to: SimNode,
): Topology {
  return withParts(
    t,
    [mid],
    [edge(from.id, mid.id, e.weight), edge(mid.id, to.id)],
    [e.id],
  );
}

const midpoint = (a: SimNode, b: SimNode) => ({
  x: Math.round((a.x + b.x) / 2),
  y: Math.round((a.y + b.y) / 2),
});

/* -------------------------------------------------------------------------- */

const autoscaling: Recipe = {
  id: 'autoscaling',
  title: 'Add more servers when load rises',
  goal: 'The number of copies of a part follows the load, within a floor and a ceiling you set.',
  useWhen:
    'A server fills up at peak and sits idle the rest of the day, and you would rather pay for the peak only while it lasts.',
  needs: 'A server, worker, database or cache to resize.',
  steps: [
    'Add an Autoscaler from the parts list.',
    `${DRAW}, starting from the Autoscaler and ending on the part it should resize. The line is dashed: it carries no requests, it only says which part is being watched.`,
    'Select the Autoscaler and set its floor and ceiling, in instances (machines), not slots. The floor is what always runs; the ceiling is the most it may grow to.',
    'Raise the load and watch the instance count of the part climb after a delay.',
  ],
  watch:
    "The part's instance count rising a few seconds after the load does. Requests that arrive in that gap still fail: new capacity takes time to boot.",
  limits:
    'It does not help a part with no count of copies (a queue, an object store), and it cannot beat a limit somewhere else: a database behind a bigger fleet is still the limit.',
  example: 'Autoscaling service',
  apply(t, selected) {
    // A server first: a balancer or a database is a poorer thing to guess at.
    const target =
      pick(t, selected, ['service', 'worker', 'db', 'cache']) ??
      pick(t, selected, ['lb', 'cdn']);
    if (!target || behaviourFor(target.kind).scaleField !== 'instances')
      return refuse(
        'Add a server, worker, database or cache first: there is nothing to resize.',
      );
    const already = t.edges.some(
      (e) =>
        e.to === target.id &&
        byId(t, e.from)?.kind === 'autoscaler' &&
        (e.control === true || behaviourFor('autoscaler').controlsTarget === true),
    );
    if (already)
      return refuse(`${target.label} already has an autoscaler watching it.`);
    const fleet = fleetSize(target.kind, target.config);
    const spot = freeSpot(t, target.x, target.y + NODE_H + GAP);
    const scaler = make(t, 'autoscaler', spot.x, spot.y, `${target.label} autoscaler`, {
      minCapacity: fleet,
      maxCapacity: Math.max(fleet * 4, fleet + 3),
    });
    return {
      ok: true,
      topology: withParts(t, [scaler], [edge(scaler.id, target.id, 1, true)]),
      added: [scaler.id],
      message: `Added an autoscaler under ${target.label}, joined to it by a control line. It keeps between ${fleet} and ${Math.max(fleet * 4, fleet + 3)} instances.`,
    };
  },
};

const readReplica: Recipe = {
  id: 'read-replica',
  title: 'Spread reads over copies of the database',
  goal: 'Reads are served by several copies, so the database stops being the limit for read-heavy traffic.',
  useWhen: 'The database is full and most of what it is asked is reads.',
  needs: 'A database.',
  steps: [
    'Add a Read Replicas part. The primary and its copies are one part, so there is nothing to wire between them.',
    "Give it the database's slots and service time, then delete the Database (its lines go with it) and draw the line from your server into the Read Replicas part instead. Do the same for any line that left the Database.",
    'Select it and set how many replicas there are, how far behind they run (replication lag), and what share of requests are reads.',
    'Watch the stale-read rate as you raise the lag.',
  ],
  watch:
    'Reads scale with the number of replicas; the stale rate climbs with the lag, because a read can arrive before the write it should have seen.',
  limits:
    'Writes still go to the one primary, so a write-heavy load gains nothing, and a read can be out of date by the replication lag.',
  example: 'Read replicas',
  apply(t, selected) {
    const db = pick(t, selected, ['db']);
    if (!db) {
      return pick(t, selected, ['replica'])
        ? refuse('That is already a replica set.')
        : refuse('Add a database first: there is nothing to put copies of.');
    }
    // One half of a failover pair would leave the pair uneven: the standby
    // would still be a plain database that cannot serve the replicas' reads.
    if (hasEdge(t, (e) => e.to === db.id && byId(t, e.from)?.kind === 'region'))
      return refuse(
        `${db.label} is one side of a failover pair, and copies on only one side would leave the pair uneven. Put the copies on a database that is not part of a pair.`,
      );
    const replica: SimNode = {
      ...db,
      kind: 'replica',
      label: db.label.toLowerCase().includes('replica')
        ? db.label
        : `${db.label} with replicas`,
      // Everything the database was set to stays; what only a replica set reads is added.
      config: {
        ...defaultConfig('replica'),
        ...db.config,
        replicaCount: 3,
        replicationLagMs: 60,
        readFraction: 0.85,
      },
    };
    return {
      ok: true,
      topology: { ...t, nodes: t.nodes.map((n) => (n.id === db.id ? replica : n)) },
      added: [db.id],
      message: `Turned ${db.label} into a replica set: the primary and 3 copies, 85% of requests reads, 60 ms of lag. Every line into it stayed.`,
    };
  },
};

const cacheAside: Recipe = {
  id: 'cache-aside',
  title: 'Put a cache in front of the database',
  goal: 'Most reads are answered from memory, and the database only sees the misses.',
  useWhen: 'The database is the limit and the same data is read again and again.',
  needs: 'A line from a server to a database.',
  steps: [
    'Add a Cache from the parts list.',
    'Delete the line from the server to the database.',
    `${DRAW}: from the server to the Cache, then from the Cache to the database.`,
    'Select the Cache and set its hit rate: the share of reads it answers without going on.',
  ],
  watch:
    "The database's read load falling to (1 − hit rate) of what the server sends. Drop the hit rate and it comes straight back. Writes still go through.",
  limits:
    'It does nothing for writes, and a cold or small cache sends everything through to the database. Stale data is the price.',
  example: 'Cache aside',
  apply(t, selected) {
    const links = storeLinks(t, selected).filter((l) => l.from.kind === 'service');
    if (links.length === 0)
      return refuse('Wire a server to a database first: the cache goes between them.');
    const link = links.find(
      (l) =>
        !hasEdge(
          t,
          (e) =>
            (e.to === l.to.id || e.to === l.from.id) &&
            byId(t, e.from)?.kind === 'cache',
        ) &&
        !hasEdge(t, (e) => e.from === l.from.id && byId(t, e.to)?.kind === 'cache'),
    );
    if (!link) return refuse('There is already a cache in front of that database.');
    const mid = midpoint(link.from, link.to);
    const spot = freeSpot(t, mid.x, mid.y);
    const cache = make(t, 'cache', spot.x, spot.y, 'Cache', {
      capacity: 64,
      serviceMs: 2,
      hitRate: 0.85,
      queueLimit: 256,
    });
    return {
      ok: true,
      topology: splice(t, link.edge, cache, link.from, link.to),
      added: [cache.id],
      message: `Put a cache between ${link.from.label} and ${link.to.label}, at an 85% hit rate.`,
    };
  },
};

const queueWorker: Recipe = {
  id: 'queue-worker',
  title: 'Take slow work off the request path',
  goal: 'A burst is held in a queue and worked off at the pace the workers can sustain, instead of failing requests.',
  useWhen:
    'Work does not have to finish before the caller gets its answer, and it arrives in bursts.',
  needs: 'A line from a server to a database.',
  steps: [
    'Add a Queue and a Worker from the parts list.',
    'Delete the line from the server to the database.',
    `${DRAW}: from the server to the Queue, from the Queue to the Worker, from the Worker to the database.`,
    "Set the Worker's slots and time per job; they decide how fast the queue drains.",
  ],
  watch:
    'The queue depth growing during a burst and shrinking after it, while the callers keep getting answers.',
  limits:
    'The work finishes later, not sooner, and if workers are slower than arrivals for long enough the queue only grows.',
  example: 'Async workers',
  apply(t, selected) {
    const links = storeLinks(t, selected).filter((l) => l.from.kind === 'service');
    if (links.length === 0)
      return refuse('Wire a server to a database first: the queue goes between them.');
    const link = links.find(
      (l) =>
        !hasEdge(t, (e) => e.from === l.from.id && byId(t, e.to)?.kind === 'queue') &&
        !hasEdge(t, (e) => e.to === l.to.id && byId(t, e.from)?.kind === 'worker'),
    );
    if (!link) return refuse('That work already goes through a queue and a worker.');
    const m = midpoint(link.from, link.to);
    const qSpot = freeSpot(t, m.x, m.y);
    const queue = make(t, 'queue', qSpot.x, qSpot.y, 'Queue');
    const wSpot = freeSpot(t, qSpot.x + NODE_W + GAP, qSpot.y, [queue]);
    const worker = make(
      t,
      'worker',
      wSpot.x,
      wSpot.y,
      'Worker',
      { capacity: 16, serviceMs: 20 },
      [queue],
    );
    return {
      ok: true,
      topology: withParts(
        t,
        [queue, worker],
        [
          edge(link.from.id, queue.id, link.edge.weight),
          edge(queue.id, worker.id),
          edge(worker.id, link.to.id),
        ],
        [link.edge.id],
      ),
      added: [queue.id, worker.id],
      message: `Put a queue and a worker between ${link.from.label} and ${link.to.label}.`,
    };
  },
};

/**
 * What the parts behind these ones can sustain, in requests a second: the
 * lowest of slots over service time across every server, worker, database and
 * replica set reachable from them, each divided by the share of traffic that
 * gets past the caches and CDNs in front of it. An estimate from the settings,
 * not a run, and null when nothing on the way has a service time.
 */
function sustainableRate(t: Topology, starts: readonly string[]): number | null {
  const edges = requestEdges(t);
  const best = new Map<string, number>();
  const queue: { id: string; pass: number }[] = starts.map((id) => ({ id, pass: 1 }));
  let lowest: number | null = null;
  while (queue.length > 0) {
    const { id, pass } = queue.shift()!;
    const n = byId(t, id);
    if (!n || (best.get(id) ?? 0) >= pass) continue;
    best.set(id, pass);
    let next = pass;
    if (
      ['service', 'worker', 'db', 'replica'].includes(n.kind) &&
      n.config.serviceMs > 0
    ) {
      const slots = n.config.capacity * fleetSize(n.kind, n.config);
      const rate = (slots * 1000) / n.config.serviceMs / Math.max(pass, 0.05);
      lowest = lowest === null ? rate : Math.min(lowest, rate);
    }
    if (n.kind === 'cache' || n.kind === 'cdn')
      next = pass * Math.max(0.05, 1 - (n.config.hitRate ?? 0));
    for (const e of edges) if (e.from === id) queue.push({ id: e.to, pass: next });
  }
  return lowest;
}

/** A part to put between a client and what it calls. */
function inFrontOfClient(
  t: Topology,
  selected: readonly string[],
  kind: NodeKind,
  label: string,
  patchIn: Partial<SimNode['config']>,
): Applied | Refusal {
  let patch = patchIn;
  const client = pick(t, selected, ['client']);
  if (!client)
    return refuse('Add a client first: this goes between it and what it calls.');
  const out = requestEdges(t).filter((e) => e.from === client.id);
  if (out.length === 0) return refuse(`Connect ${client.label} to something first.`);
  if (out.some((e) => byId(t, e.to)?.kind === kind))
    return refuse(`${client.label} already goes through a ${label.toLowerCase()}.`);
  const first = byId(t, out[0]!.to)!;
  // A limiter only protects if it sits just under what the system can serve,
  // and that is the slowest part on the way, not the first: slots over service
  // time for each server, worker and database behind the client, taking a cache
  // or CDN's hit rate into account, less a tenth. Where nothing can be worked
  // out the part's own default stands.
  let estimate: number | null = null;
  if (kind === 'ratelimiter') {
    estimate = sustainableRate(
      t,
      out.map((e) => e.to),
    );
    if (estimate !== null) {
      const rate = Math.max(1, Math.floor((estimate * 0.9) / 10) * 10 || 1);
      patch = { ...patch, rateLimitRps: rate, burst: rate };
    }
  }
  const others = t.nodes.filter(
    (n) => n.kind === 'client' && n.id !== client.id,
  ).length;
  const spot = freeSpot(t, Math.round((client.x + first.x) / 2), client.y);
  const part = make(t, kind, spot.x, spot.y, label, patch);
  return {
    ok: true,
    topology: withParts(
      t,
      [part],
      [edge(client.id, part.id), ...out.map((e) => edge(part.id, e.to, e.weight))],
      out.map((e) => e.id),
    ),
    added: [part.id],
    message: `Put a ${label.toLowerCase()}${patch.rateLimitRps && estimate !== null ? ` (${patch.rateLimitRps} requests a second, 90% of what the slowest part behind it works out to serve)` : ''} between ${client.label} and ${out.map((e) => byId(t, e.to)?.label ?? e.to).join(', ')}.${others > 0 ? ` The other ${others === 1 ? 'client is' : `${others} clients are`} not limited: add one for each.` : ''}`,
  };
}

const rateLimiter: Recipe = {
  id: 'rate-limiter',
  title: 'Refuse excess traffic instead of queueing it',
  goal: 'Traffic above a rate you choose is turned away at once, so what is let through still gets served quickly.',
  useWhen:
    'A flood or a misbehaving client could push the system past what it can serve.',
  needs: 'A client wired to something.',
  steps: [
    'Add a Rate Limiter from the parts list.',
    'Delete the line from the client to the server.',
    `${DRAW}: from the client to the Rate Limiter, then from the Rate Limiter to the server.`,
    'Select it and set the rate it lets through, a little under what the system can serve, and the burst it allows.',
  ],
  watch:
    'Above the rate, some requests are turned away and the rest keep their speed. Without it, all of them slow down and then fail together.',
  limits:
    'It protects the system, not the callers it refuses. Set it above what the system serves and it protects nothing.',
  example: 'Rate limited API',
  apply: (t, selected) =>
    inFrontOfClient(t, selected, 'ratelimiter', 'Rate Limiter', {
      rateLimitRps: 100,
      burst: 100,
    }),
};

const cdn: Recipe = {
  id: 'cdn',
  title: 'Answer repeat requests at the edge',
  goal: 'A share of requests never reaches your servers because the edge already has the answer.',
  useWhen: 'Many users ask for the same content: pages, images, downloads.',
  needs: 'A client wired to something.',
  steps: [
    'Add a CDN from the parts list.',
    'Delete the line from the client to the server.',
    `${DRAW}: from the client to the CDN, then from the CDN to the server.`,
    'Select the CDN and set its hit rate.',
  ],
  watch:
    'The origin server seeing only the misses: at a 0.9 hit rate, a tenth of the traffic.',
  limits:
    'It only helps requests that can be served from a copy: not writes, not per-user answers.',
  example: 'CDN and origin',
  apply: (t, selected) =>
    inFrontOfClient(t, selected, 'cdn', 'CDN', { hitRate: 0.9, serviceMs: 5 }),
};

const circuitBreaker: Recipe = {
  id: 'circuit-breaker',
  title: 'Stop calling something that is failing',
  goal: 'When a dependency is down the caller fails fast and stops loading it, instead of waiting on it and piling up.',
  useWhen: 'A service calls another one that can go down or slow down.',
  needs: 'A line from a part to a service it calls.',
  steps: [
    'Add a Circuit Breaker from the parts list.',
    'Delete the line from the caller to the dependency.',
    `${DRAW}: from the caller to the Circuit Breaker, then from the Circuit Breaker to the dependency.`,
    'Select it and set when it trips: the share of failing calls in a window, and how long it stays open before it tries again.',
  ],
  watch:
    'When the dependency fails, the breaker opens and calls fail at once; after the open time it lets a few through to see if the dependency is back.',
  limits:
    'It does not make the dependency work. The calls it blocks still fail, only faster.',
  example: 'Circuit breaker',
  apply(t, selected) {
    const edges = requestEdges(t);
    // A call that already goes through a breaker is not a candidate.
    const guarded = (to: SimNode) =>
      to.kind === 'breaker' ||
      hasEdge(t, (e) => e.to === to.id && byId(t, e.from)?.kind === 'breaker');
    const candidate = (e: SimEdge): Link | undefined => {
      const from = byId(t, e.from);
      const to = byId(t, e.to);
      return from &&
        to &&
        ['service', 'worker'].includes(from.kind) &&
        to.kind !== 'client' &&
        !guarded(to)
        ? { edge: e, from, to }
        : undefined;
    };
    const near = edges.filter(
      (e) => selected.includes(e.from) || selected.includes(e.to),
    );
    const link = [...near, ...edges.filter((e) => !near.includes(e))]
      .map(candidate)
      .find((c) => c !== undefined);
    if (!link) {
      return hasEdge(t, (e) => byId(t, e.to)?.kind === 'breaker')
        ? refuse('Every call there is already behind a circuit breaker.')
        : refuse(
            'Wire a service to something it calls first: the breaker goes between them.',
          );
    }
    const mid = midpoint(link.from, link.to);
    const spot = freeSpot(t, mid.x, mid.y);
    const breaker = make(t, 'breaker', spot.x, spot.y, 'Circuit Breaker');
    return {
      ok: true,
      topology: splice(t, link.edge, breaker, link.from, link.to),
      added: [breaker.id],
      message: `Put a circuit breaker between ${link.from.label} and ${link.to.label}.`,
    };
  },
};

const twoZones: Recipe = {
  id: 'two-zones',
  title: 'Survive losing a zone',
  goal: 'The same server runs in two availability zones behind a load balancer, so losing one leaves the other serving.',
  useWhen: 'One server is a single point of failure.',
  needs: 'A server that is not already in a zone.',
  steps: [
    'Add a Load Balancer in front of the server.',
    'Copy the server (Ctrl+D) and give each of the two a section frame labelled with its zone: pick the Section tool (at the bottom of the parts list) and draw one round each.',
    `${DRAW}: from the Load Balancer to each server, and from each server to whatever the first one called.`,
    "Set the balancer's health check: it is how long requests keep going to a dead zone.",
    'Open "How much it can bear": it reports what is left with each zone down.',
  ],
  watch:
    'With one zone down, requests fail until the health check notices, then the other zone carries everything, if it was sized for it.',
  limits:
    "A single database behind both zones is still one zone's worth of failure. This protects the servers, not the data.",
  example: 'Two availability zones',
  apply(t, selected) {
    const server = pick(t, selected, ['service']);
    if (!server)
      return refuse('Add a server first: there is nothing to run in two zones.');
    const sections = (t.annotations ?? []).filter((a) => a.kind === 'section');
    const inside = sections.some(
      (s) =>
        server.x >= s.x &&
        server.y >= s.y &&
        server.x + NODE_W <= s.x + s.width &&
        server.y + NODE_H <= s.y + s.height,
    );
    if (inside) return refuse(`${server.label} is already inside a section.`);
    const ins = requestEdges(t).filter((e) => e.to === server.id);
    const outs = requestEdges(t).filter((e) => e.from === server.id);
    const lbSpot = freeSpot(t, Math.max(0, server.x - (NODE_W + GAP)), server.y);
    // Behind a balancer already: the copy joins that one, not a second in front of it.
    const upstream = ins.map((e) => byId(t, e.from)).find((n) => n?.kind === 'lb');
    const lb =
      upstream ??
      make(t, 'lb', lbSpot.x, lbSpot.y, 'Load Balancer', { healthCheckMs: 5000 });
    const bY = server.y + 2 * (NODE_H + GAP) + GAP;
    const spotB = freeSpot(t, server.x, bY, [lb]);
    const copy: SimNode = {
      ...server,
      id: makeNode('service', 0, 0, undefined, taken(t, [lb])).id,
      x: spotB.x,
      y: spotB.y,
      label: `${server.label} in zone b`,
      config: { ...server.config },
    };
    const a: SimNode = { ...server, label: `${server.label} in zone a` };
    const section = (id: string, label: string, tone: number, n: SimNode) => ({
      id,
      kind: 'section' as const,
      label,
      x: n.x - 28,
      y: n.y - 16,
      width: NODE_W + 56,
      height: NODE_H + 32,
      tone,
    });
    const base = `zone-${copy.id}`;
    const next: Topology = {
      ...t,
      nodes: [
        ...t.nodes.map((n) => (n.id === server.id ? a : n)),
        ...(upstream ? [] : [lb]),
        copy,
      ],
      edges: [
        ...t.edges.filter((e) => upstream || !ins.some((i) => i.id === e.id)),
        ...(upstream ? [] : ins.map((e) => edge(e.from, lb.id, e.weight))),
        edge(lb.id, server.id),
        edge(lb.id, copy.id),
        ...outs.map((e) => edge(copy.id, e.to, e.weight)),
      ].filter((e, i, all) => all.findIndex((o) => o.id === e.id) === i),
      annotations: [
        ...(t.annotations ?? []),
        section(`${base}-a`, 'Availability zone a', 0, a),
        section(`${base}-b`, 'Availability zone b', 3, copy),
      ],
    };
    return {
      ok: true,
      topology: next,
      added: [lb.id, copy.id],
      message: `Put ${server.label} in two zones behind ${upstream ? upstream.label : 'a load balancer'}, each in its own section.${upstream ? ' The other servers behind it stay outside any zone.' : ''}`,
    };
  },
};

export const RECIPES: readonly Recipe[] = [
  autoscaling,
  readReplica,
  cacheAside,
  queueWorker,
  rateLimiter,
  cdn,
  twoZones,
  circuitBreaker,
];

export const recipeById = (id: string): Recipe | undefined =>
  RECIPES.find((r) => r.id === id);
