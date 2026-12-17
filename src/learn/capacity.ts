import { nodesInSection, sectionsOf } from '../components/zones';
import { usageOf } from '../content/vendors/cost';
import { Engine } from '../sim/engine';
import { measureWindow, playTo, withLoad } from '../sim/judge';
import type { Goal } from '../sim/challenge';
import type {
  FaultEvent,
  NodeKind,
  SimNode,
  SimSnapshot,
  Topology,
  TrafficPattern,
} from '../sim/types';

/* ==========================================================================
   How much load a design can bear, and how much it keeps when a zone goes.

   The simulator already answers "what happens at this load". This answers the
   question people actually have: "how much is the most it can take, and what
   gives out first". It plays the design at a steady load, checks the result
   against an objective, and moves the load up or down until it has bracketed
   the highest load that still meets it.

   Nothing here is estimated. Every figure is read from a real run of the
   engine, so the limit is only as good as the model, and the model is the
   simulator's. The search is deterministic: the same design, objective and
   seed give the same limit.

   A zone is a section on the canvas (see components/zones.ts). Losing one is
   played from the start of the run, and the run is given long enough that the
   balancers and switches have noticed, so what is measured is the design in
   its degraded steady state. The time it takes to notice is reported on its
   own, from the settings that decide it, because a steady state hides it.
   ========================================================================== */

/** What "still working" means. */
export interface Slo {
  /** The slowest 1 in 100 requests must come back within this many ms. */
  p99Ms: number;
  /** No more than this share of requests may fail, in percent. */
  errorPct: number;
}

export const DEFAULT_SLO: Slo = { p99Ms: 300, errorPct: 1 };

/** One steady run at one load. */
export interface Probe {
  rps: number;
  passed: boolean;
  /** Share of requests that failed, in percent. Null when none settled. */
  errorPct: number | null;
  p99Ms: number | null;
}

export interface Limit {
  /**
   * found:  `rps` is the highest load that met the objective, within a few
   *         percent; the next one up did not.
   * none:   even a trickle missed it, so there is no safe load.
   * beyond: the design met it at the highest load tried, so the limit is at
   *         least `rps` and the search stopped there.
   */
  status: 'found' | 'none' | 'beyond';
  rps: number;
  probes: Probe[];
  /**
   * The system as it stood at the lowest load that missed, if any missed, so
   * the part holding it back can be named. Plain data: this runs in a worker,
   * and naming the part needs the drawing layer, which a worker does not have.
   */
  failedAt: { rps: number; snapshot: SimSnapshot } | null;
  /**
   * What each part was doing at the highest load that met the objective:
   * requests finished and running time, a second, by node id. What the
   * charges that follow the load are worked out from, so a cost at the limit
   * can be told from the cost at the load offered now. Absent when no load met
   * it, and in a report made before it was kept.
   */
  usage?: { rates: Record<string, number>; busy: Record<string, number> };
}

export interface SearchOptions {
  seed?: number;
  /** Simulated seconds to let the run settle before it is measured. */
  warmupS?: number;
  /** Simulated seconds measured. */
  windowS?: number;
  /** The most load worth probing, in requests a second. */
  ceilingRps?: number;
  /** Bisection rounds once the limit is bracketed. */
  rounds?: number;
}

const FRAME_MS = 1000 / 60;
const DEFAULT_WARMUP_S = 10;
const DEFAULT_WINDOW_S = 20;
const DEFAULT_CEILING_RPS = 50_000;
const DEFAULT_ROUNDS = 6;
/** Load grows by this factor between probes while searching upward. */
const GROWTH = 1.6;

/** Offered load, summed across clients. */
export function offeredLoad(topology: Topology): number {
  return topology.nodes
    .filter((n) => n.kind === 'client')
    .reduce((sum, n) => sum + (n.config.rps || 0), 0);
}

function goalsFor(slo: Slo): Goal[] {
  return [
    { metric: 'errorRate', max: slo.errorPct },
    { metric: 'p99', max: slo.p99Ms },
  ];
}

interface Played {
  probe: Probe;
  /** The system as it stood at the end of the window. */
  snapshot: SimSnapshot;
}

/** Play one design at one steady load and judge it against the objective. */
function* playAt(
  design: Topology,
  rps: number,
  slo: Slo,
  seed: number,
  warmupMs: number,
  windowMs: number,
): Generator<void, Played, void> {
  const loaded = withLoad(design, rps);
  const engine = new Engine(loaded, seed);
  const endMs = warmupMs + windowMs;
  for (const _ of playTo(engine, warmupMs, FRAME_MS, endMs)) yield;
  engine.startTally();
  for (const _ of playTo(engine, endMs, FRAME_MS, endMs)) yield;
  engine.stopTally();
  const tally = engine.readTally();
  if (tally === null) throw new Error('tally missing after a run');
  const m = measureWindow(goalsFor(slo), tally, {
    writes: false,
    jobs: false,
    queueDepth: null,
  });
  const probe: Probe = {
    rps,
    passed: m.outcome === 'passed',
    errorPct: m.loss === null ? null : m.loss * 100,
    p99Ms: m.p99,
  };
  return { probe, snapshot: engine.snapshot() };
}

/**
 * Three significant figures, rounded DOWN: a limit that is read out must be a
 * load that was measured to pass, never one a rounding step nudged above it.
 */
function round3(n: number): number {
  if (n <= 0) return 0;
  const scale = 10 ** (Math.floor(Math.log10(n)) - 2);
  return Math.floor(n / scale) * scale;
}

/**
 * The highest steady load this design meets the objective at.
 *
 * Yields between slices of a run so a caller can keep a page responsive; the
 * returned value is the answer.
 */
export function* findLimit(
  design: Topology,
  slo: Slo = DEFAULT_SLO,
  opts: SearchOptions = {},
): Generator<void, Limit, void> {
  const seed = opts.seed ?? 1;
  const warmupMs = (opts.warmupS ?? DEFAULT_WARMUP_S) * 1000;
  const windowMs = (opts.windowS ?? DEFAULT_WINDOW_S) * 1000;
  const ceiling = opts.ceilingRps ?? DEFAULT_CEILING_RPS;
  const rounds = opts.rounds ?? DEFAULT_ROUNDS;

  const probes: Probe[] = [];
  let lowestFail: { rps: number; snapshot: SimSnapshot } | null = null;
  // An object, not a `let`: it is written inside the closure below.
  const best: { rps: number; usage?: Limit['usage'] } = { rps: -1 };

  const attempt = function* (rps: number): Generator<void, boolean, void> {
    const played = yield* playAt(design, rps, slo, seed, warmupMs, windowMs);
    probes.push(played.probe);
    if (played.probe.passed && rps >= best.rps) {
      // Copied now: the snapshot is one object the engine mutates in place.
      best.rps = rps;
      best.usage = usageOf(design.nodes, played.snapshot.nodes);
    }
    if (!played.probe.passed && (lowestFail === null || rps < lowestFail.rps)) {
      lowestFail = { rps, snapshot: structuredClone(played.snapshot) };
    }
    return played.probe.passed;
  };

  const start = Math.max(10, offeredLoad(design));
  let lo = 0;
  let hi = Infinity;

  if (yield* attempt(start)) {
    lo = start;
    let next = start * GROWTH;
    for (;;) {
      if (next >= ceiling) {
        if (yield* attempt(ceiling)) {
          return {
            status: 'beyond',
            rps: ceiling,
            probes,
            failedAt: null,
            usage: best.usage,
          };
        }
        hi = ceiling;
        break;
      }
      if (yield* attempt(next)) {
        lo = next;
        next *= GROWTH;
      } else {
        hi = next;
        break;
      }
    }
  } else {
    hi = start;
    let next = start / GROWTH;
    for (;;) {
      if (next < 1) {
        if (yield* attempt(1)) {
          lo = 1;
          break;
        }
        return { status: 'none', rps: 0, probes, failedAt: lowestFail };
      }
      if (yield* attempt(next)) {
        lo = next;
        break;
      }
      hi = next;
      next /= GROWTH;
    }
  }

  for (let i = 0; i < rounds && hi / lo > 1.03; i++) {
    const mid = (lo + hi) / 2;
    if (yield* attempt(mid)) lo = mid;
    else hi = mid;
  }

  return {
    status: 'found',
    rps: round3(lo),
    probes,
    failedAt: lowestFail,
    usage: best.usage,
  };
}

/* ---------------- traffic that changes over time ---------------- */

/**
 * What a client's pattern multiplies its baseline by, at the highest and on
 * average over a cycle. These are the engine's own figures (sim/engine.ts,
 * `effectiveRps`), written out here because the engine keeps them private;
 * capacity.shape.test.ts plays the engine and fails if the two drift.
 * A pattern that only changes how arrivals are grouped (bursty, herd) keeps
 * the average and the peak of its baseline, and a ramp ends at its baseline.
 */
export function patternFactors(pattern: TrafficPattern | undefined): {
  peak: number;
  mean: number;
} {
  switch (pattern) {
    case 'spike':
      // quiet at a tenth for 90% of the cycle, 4x for the last 10%
      return { peak: 4, mean: 0.9 * 0.1 + 0.1 * 4 };
    case 'diurnal':
      // a cosine between a quarter and twice the baseline
      return { peak: 2, mean: (0.25 + 2) / 2 };
    default:
      return { peak: 1, mean: 1 };
  }
}

export interface Shape {
  /** Offered at the baseline each client was set to, summed. */
  baselineRps: number;
  /** The most it is offered at any moment of a cycle. */
  peakRps: number;
  /** What it is offered on average over a cycle. */
  meanRps: number;
  /** True when some client's pattern moves the rate at all. */
  varies: boolean;
}

/** How the offered load moves over time, from the clients' patterns. */
export function shapeOf(topology: Topology): Shape {
  let baselineRps = 0;
  let peakRps = 0;
  let meanRps = 0;
  let varies = false;
  for (const n of topology.nodes) {
    if (n.kind !== 'client') continue;
    const rps = n.config.rps || 0;
    const f = patternFactors(n.config.traffic);
    baselineRps += rps;
    peakRps += rps * f.peak;
    meanRps += rps * f.mean;
    if (f.peak !== 1 || f.mean !== 1) varies = true;
  }
  return { baselineRps, peakRps, meanRps, varies };
}

/* ---------------- a part that gets slow ---------------- */

/** How many times slower the part becomes. A slow part, not a dead one. */
export const SLOW_FACTOR = 3;

/** Kinds that sit at the end of a request's path and are slowed as a group. */
const DEPENDENCY_KINDS: readonly NodeKind[] = [
  'db',
  'replica',
  'shard',
  'cache',
  'searchindex',
  'objectstore',
];
/** The most slow cases in a report, so it stays quick to work out. */
const MAX_SLOW_CASES = 2;

export interface SlowCase {
  /** The kind slowed, e.g. `db`. */
  kind: NodeKind;
  /** What the first part of that kind is called, and how many more are slowed with it. */
  label: string;
  nodeIds: string[];
  factor: number;
  limit: Limit;
}

/** The design with these parts slowed from the first moment. */
export function withSlow(
  design: Topology,
  nodes: readonly SimNode[],
  factor = SLOW_FACTOR,
): Topology {
  const faults: FaultEvent[] = nodes.map((n) => ({
    atMs: 0,
    action: 'inject',
    nodeId: n.id,
    kind: 'slow',
    opts: { factor },
  }));
  return { ...design, faults: [...(design.faults ?? []), ...faults] };
}

/**
 * The groups of parts worth slowing: dependencies at the end of a path, that
 * nothing downstream of them waits on, one group a kind.
 */
export function slowCandidates(
  design: Topology,
): { kind: NodeKind; label: string; nodes: SimNode[] }[] {
  const feeds = new Set(design.edges.filter((e) => !e.control).map((e) => e.from));
  const groups: { kind: NodeKind; label: string; nodes: SimNode[] }[] = [];
  for (const kind of DEPENDENCY_KINDS) {
    const nodes = design.nodes.filter((n) => n.kind === kind && !feeds.has(n.id));
    if (nodes.length === 0) continue;
    const first = nodes[0]?.label ?? kind;
    groups.push({
      kind,
      label: nodes.length > 1 ? `${first} and ${nodes.length - 1} more` : first,
      nodes,
    });
  }
  return groups.slice(0, MAX_SLOW_CASES);
}

/* ---------------- losing a zone ---------------- */

export interface ZoneCase {
  /** The section's id and label. */
  id: string;
  label: string;
  /** What goes down with it. */
  nodeIds: string[];
  limit: Limit;
  /**
   * How long, in ms, requests fail while the balancers and switches in front
   * of the zone notice. Null when something never notices: a balancer with no
   * health check keeps sending to a dead server for good.
   */
  noticeMs: number | null;
}

/** The design with every component in the zone down from the first moment. */
export function withZoneDown(design: Topology, nodes: readonly SimNode[]): Topology {
  const faults: FaultEvent[] = nodes.map((n) => ({
    atMs: 0,
    action: 'inject',
    nodeId: n.id,
    kind: 'crash',
  }));
  return { ...design, faults: [...(design.faults ?? []), ...faults] };
}

/**
 * How long the parts in front of a zone take to notice it is gone, from the
 * settings that decide it. Not measured: a steady state hides it.
 */
export function noticeTime(design: Topology, down: ReadonlySet<string>): number | null {
  let worst = 0;
  for (const n of design.nodes) {
    const feeds = design.edges.some((e) => e.from === n.id && down.has(e.to));
    if (!feeds) continue;
    if (n.kind === 'lb') {
      const check = n.config.healthCheckMs ?? 0;
      if (!(check > 0)) return null;
      worst = Math.max(worst, check);
    } else if (n.kind === 'region') {
      worst = Math.max(worst, Math.max(0, n.config.failoverMs ?? 0));
    }
  }
  return worst;
}

export interface CapacityReport {
  offeredRps: number;
  /**
   * How the offered load moves over a cycle of the clients' patterns. Absent
   * in a report made before it was kept.
   */
  shape?: Shape;
  /** The limit with one dependency slowed, a kind at a time. Absent before it was kept. */
  slow?: SlowCase[];
  slo: Slo;
  healthy: Limit;
  zones: ZoneCase[];
  /**
   * Requests each component finished a second, at the load the design is
   * offered now. What a per-request price is multiplied by.
   */
  servedAtOffered: Record<string, number>;
  /**
   * Seconds of running time a second each component spent, at the same load.
   * What a function billed by time is multiplied by. Absent in a report made
   * before it was kept.
   */
  busyAtOffered?: Record<string, number>;
}

/** The zones of a design: the sections with something that can fail inside. */
export function zonesOf(
  design: Topology,
): { id: string; label: string; nodes: SimNode[] }[] {
  return sectionsOf(design)
    .map((s) => ({
      id: s.id,
      label: s.label || 'Unnamed zone',
      nodes: nodesInSection(design.nodes, s).filter((n) => n.kind !== 'client'),
    }))
    .filter((z) => z.nodes.length > 0);
}

export interface ReportProgress {
  /** What is being worked out now. */
  step: string;
  done: number;
  total: number;
}

/**
 * The limit of a design as it is, and again with each zone down.
 *
 * Yields the progress between slices of a run.
 */
export function* capacityReport(
  design: Topology,
  slo: Slo = DEFAULT_SLO,
  opts: SearchOptions = {},
): Generator<ReportProgress, CapacityReport, void> {
  const zones = zonesOf(design);
  const slowGroups = slowCandidates(design);
  const total = 1 + zones.length + slowGroups.length;
  const progress = (step: string, done: number): ReportProgress => ({
    step,
    done,
    total,
  });

  yield progress('With every zone up', 0);
  const healthy = yield* relay(findLimit(design, slo, opts), () =>
    progress('With every zone up', 0),
  );

  const servedAtOffered: Record<string, number> = {};
  let busyAtOffered: Record<string, number> = {};
  {
    const offered = offeredLoad(design);
    const run = playAt(
      design,
      offered,
      slo,
      opts.seed ?? 1,
      (opts.warmupS ?? DEFAULT_WARMUP_S) * 1000,
      (opts.windowS ?? DEFAULT_WINDOW_S) * 1000,
    );
    const played = yield* relay(run, () => progress('At the load offered now', 0));
    for (const [id, st] of Object.entries(played.snapshot.nodes)) {
      servedAtOffered[id] = Math.max(0, st.throughput ?? 0);
    }
    busyAtOffered = usageOf(design.nodes, played.snapshot.nodes).busy;
  }

  const cases: ZoneCase[] = [];
  for (const [i, z] of zones.entries()) {
    const label = `With ${z.label} down`;
    const down = new Set(z.nodes.map((n) => n.id));
    const noticeMs = noticeTime(design, down);
    // Settle past the time it takes to notice, so the run measures the
    // design after it has recovered rather than the gap before.
    const settleS = noticeMs === null ? 20 : Math.max(10, noticeMs / 1000 + 8);
    const limit = yield* relay(
      findLimit(withZoneDown(design, z.nodes), slo, {
        ...opts,
        warmupS: Math.min(120, settleS),
      }),
      () => progress(label, i + 1),
    );
    cases.push({ id: z.id, label: z.label, nodeIds: [...down], limit, noticeMs });
  }
  const slow: SlowCase[] = [];
  for (const [i, g] of slowGroups.entries()) {
    const label = `With ${g.label} ${SLOW_FACTOR}x slower`;
    const limit = yield* relay(findLimit(withSlow(design, g.nodes), slo, opts), () =>
      progress(label, zones.length + i + 1),
    );
    slow.push({
      kind: g.kind,
      label: g.label,
      nodeIds: g.nodes.map((n) => n.id),
      factor: SLOW_FACTOR,
      limit,
    });
  }
  return {
    offeredRps: offeredLoad(design),
    shape: shapeOf(design),
    slow,
    slo,
    healthy,
    zones: cases,
    servedAtOffered,
    busyAtOffered,
  };
}

/** Pass a search's yields on as progress, and hand back its answer. */
function* relay<T>(
  inner: Generator<void, T, void>,
  at: () => ReportProgress,
): Generator<ReportProgress, T, void> {
  for (;;) {
    const step = inner.next();
    if (step.done) return step.value;
    yield at();
  }
}

/* ---------------- reading a report ---------------- */

/** Load the design can take above what it is offered now, as a share. */
export function headroom(limitRps: number, offeredRps: number): number | null {
  if (!(offeredRps > 0)) return null;
  return limitRps / offeredRps - 1;
}

/** The smallest limit across the zone cases, and the zone it belongs to. */
export function weakestZone(report: CapacityReport): ZoneCase | null {
  let worst: ZoneCase | null = null;
  for (const z of report.zones) {
    if (worst === null || z.limit.rps < worst.limit.rps) worst = z;
  }
  return worst;
}
