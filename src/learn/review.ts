import { behaviourFor } from '../sim/behaviour';
import type { NodeKind, SimNode, Topology } from '../sim/types';

/* ==========================================================================
   Design review.

   A read of the structure of a design, in the terms of the AWS Well-Architected
   reliability and performance pillars. It looks at the topology and nothing
   else: no simulation is run, so it answers instantly and every finding can
   be checked against the canvas by eye.

   It is deliberately the other half of "Can you break it?". That one plays the
   design under faults and reports what it measured. This one reads the wiring
   and reports what a reviewer would spot before anything ran. A finding here
   is a question worth asking, not a verdict: the simulator is the judge.

   WHAT IS NOT CHECKED, and the panel says so. Security, cost and sizing
   against load are not looked at; sizing needs the load, which is the
   simulator's job.
   ========================================================================== */

export type Severity = 'high' | 'medium' | 'info';
export type Pillar =
  'Reliability' | 'Performance efficiency' | 'Operational excellence';

export interface Finding {
  /** Stable per rule and subject, so a list can be keyed and a test can name one. */
  readonly id: string;
  readonly rule: RuleId;
  readonly severity: Severity;
  readonly pillar: Pillar;
  /** The parts to select on the canvas. */
  readonly nodeIds: readonly string[];
  readonly title: string;
  /** What is wrong, in the simulator's terms where it has a number to quote. */
  readonly detail: string;
  /** What to try. */
  readonly fix: string;
  /** A recipe that shows how to wire the fix, by id (learn/recipes.ts). */
  readonly recipe?: string;
}

export type RuleId =
  | 'single-point-of-failure'
  | 'no-health-check'
  | 'slow-health-check'
  | 'standby-smaller'
  | 'failover-gap'
  | 'autoscaler-no-room'
  | 'autoscaler-no-target'
  | 'autoscaler-unscalable-target'
  | 'queue-no-consumer'
  | 'wired-into-source'
  | 'queue-without-dead-letter'
  | 'write-behind'
  | 'disconnected';

/**
 * Kinds that live on one machine or one cluster in one zone unless the
 * builder does something about it. Every other kind is a regional managed
 * service that spreads itself across zones (a balancer, a CDN, SQS, SNS, S3,
 * DynamoDB, Lambda, API Gateway) and is not reported as a single point of
 * failure, because the cure is not in the builder's hands.
 */
const ZONAL: ReadonlySet<NodeKind> = new Set<NodeKind>([
  'service',
  'worker',
  'db',
  'cache',
  'searchindex',
  'graphdb',
  'timeseriesdb',
]);

const KIND_WORD: Partial<Record<NodeKind, string>> = {
  service: 'server',
  worker: 'worker',
  db: 'database',
  cache: 'cache',
  searchindex: 'search index',
  graphdb: 'graph database',
  timeseriesdb: 'time series database',
};

const RANK: Record<Severity, number> = { high: 0, medium: 1, info: 2 };

/** A request edge: a control edge, or one out of a controller, carries nothing. */
function requestChildren(t: Topology): Map<string, string[]> {
  const kinds = new Map(t.nodes.map((n) => [n.id, n.kind]));
  const out = new Map<string, string[]>();
  for (const e of t.edges) {
    const from = kinds.get(e.from);
    if (from === undefined || !kinds.has(e.to)) continue;
    if (e.control === true || behaviourFor(from).controlsTarget === true) continue;
    const list = out.get(e.from);
    if (list) list.push(e.to);
    else out.set(e.from, [e.to]);
  }
  return out;
}

/** Does a request leaving this kind take ONE of its edges (a balancer, a switch)? */
const picksOne = (kind: NodeKind): boolean => behaviourFor(kind).route !== undefined;

const instancesOf = (n: SimNode): number =>
  Math.max(1, Math.floor(n.config.instances ?? 1));

const slotsOf = (n: SimNode): number =>
  Math.max(1, n.config.capacity ?? 1) * instancesOf(n);

const seconds = (ms: number): string => {
  const s = ms / 1000;
  return `${Number.isInteger(s) ? s : s.toFixed(1)} seconds`;
};

/**
 * Parts whose loss leaves no way to serve a client.
 *
 * A request visits every downstream a part has (a server calls its cache AND
 * its queue), except where the part picks one (a balancer, a database
 * switch). So a client is served while every part it needs is up, and while
 * at least one alternative is up wherever a part offers a choice. A part is a
 * single point of failure when taking only it away leaves a client unserved.
 */
function singlePoints(t: Topology): SimNode[] {
  const kids = requestChildren(t);
  const byId = new Map(t.nodes.map((n) => [n.id, n]));
  const clients = t.nodes.filter((n) => n.kind === 'client');
  if (clients.length === 0) return [];

  const served = (gone: string | null): boolean => {
    const memo = new Map<string, boolean>();
    const alive = (id: string, path: Set<string>): boolean => {
      if (id === gone) return false;
      const hit = memo.get(id);
      if (hit !== undefined) return hit;
      // A loop adds no way out of itself.
      if (path.has(id)) return true;
      const node = byId.get(id);
      if (!node) return true;
      const next = kids.get(id) ?? [];
      path.add(id);
      let ok: boolean;
      if (next.length === 0) ok = true;
      else if (picksOne(node.kind)) ok = next.some((c) => alive(c, path));
      else ok = next.every((c) => alive(c, path));
      path.delete(id);
      memo.set(id, ok);
      return ok;
    };
    return clients.some((c) => alive(c.id, new Set()));
  };

  if (!served(null)) return [];
  return t.nodes.filter((n) => ZONAL.has(n.kind) && !served(n.id));
}

export function reviewDesign(t: Topology): Finding[] {
  const out: Finding[] = [];
  const kids = requestChildren(t);
  const byId = new Map(t.nodes.map((n) => [n.id, n]));

  /* ---- single points of failure ---- */
  for (const n of singlePoints(t)) {
    const word = KIND_WORD[n.kind] ?? 'part';
    const one = instancesOf(n) <= 1;
    out.push({
      id: `single-point-of-failure:${n.id}`,
      rule: 'single-point-of-failure',
      // A cache can usually be bypassed by falling back to the store behind
      // it, so losing it is rarely the end of service the way losing the
      // store is.
      severity: one && n.kind !== 'cache' ? 'high' : 'medium',
      pillar: 'Reliability',
      nodeIds: [n.id],
      title: `${n.label} is one failure away from zero`,
      detail: one
        ? n.kind === 'cache'
          ? 'Every request goes through this cache and there is one of it, so here nothing is served while it is down. A real application can fall back to the database, which then takes the whole load.'
          : `Every request needs this ${word}, and there is only one of it. If it fails, nothing is served until it is back.`
        : `Every request needs this ${word}. It runs ${instancesOf(n)} machines, which covers one of them failing, but it is one box on the canvas: a zone that takes them all loses it entirely.`,
      fix:
        n.kind === 'db'
          ? 'Put a standby in a second zone behind a failover switch, as in "A Multi-AZ database".'
          : n.kind === 'cache'
            ? 'Run a second node in another zone, or let the server fall back to the database when the cache is gone.'
            : 'Put a second one in another zone behind a load balancer, and check the one left can carry everything.',
    });
  }

  for (const n of t.nodes) {
    const next = (kids.get(n.id) ?? []).map((id) => byId.get(id)!).filter(Boolean);

    /* ---- balancer health checks ---- */
    if (n.kind === 'lb' && next.length >= 2) {
      const check = n.config.healthCheckMs ?? 0;
      if (!(check > 0)) {
        out.push({
          id: `no-health-check:${n.id}`,
          rule: 'no-health-check',
          severity: 'medium',
          pillar: 'Reliability',
          nodeIds: [n.id],
          title: `${n.label} never notices a dead target`,
          detail: `The health check is off, so the balancer keeps sending a dead target its share of requests for as long as it is dead. A dead server looks idle, so a least-loaded balancer picks it more often, not less. A real ALB always runs a check.`,
          fix: 'Set how long the health check takes to notice, and watch it in "Two availability zones".',
        });
      } else if (check >= 20000) {
        out.push({
          id: `slow-health-check:${n.id}`,
          rule: 'slow-health-check',
          severity: 'info',
          pillar: 'Reliability',
          nodeIds: [n.id],
          title: `${n.label} takes ${seconds(check)} to notice a dead target`,
          detail: `Until then every request it sends there fails. A shorter check shortens that, at the price of more probes and a healthy target that has one bad second being taken out.`,
          fix: 'Try 5 seconds and compare the failing share in the first half minute.',
        });
      }
    }

    /* ---- a standby that cannot take over ---- */
    if (n.kind === 'region' && next.length >= 2) {
      const [primary, ...rest] = next;
      for (const s of rest) {
        if (primary && s.kind === primary.kind && slotsOf(s) < slotsOf(primary)) {
          out.push({
            id: `standby-smaller:${s.id}`,
            rule: 'standby-smaller',
            severity: 'high',
            pillar: 'Reliability',
            nodeIds: [s.id, primary.id],
            title: `${s.label} is smaller than ${primary.label}`,
            detail: `It has ${slotsOf(s)} slots against ${slotsOf(primary)}. It idles until the day it has to carry everything the first one did, and on that day the failure is followed by a second one.`,
            fix: 'Size the standby for the full load, not for the idle load it carries today.',
          });
        }
      }
      const gap = n.config.failoverMs ?? 0;
      if (gap >= 10000) {
        out.push({
          id: `failover-gap:${n.id}`,
          rule: 'failover-gap',
          severity: 'info',
          pillar: 'Reliability',
          nodeIds: [n.id],
          title: `${n.label} serves nothing for ${seconds(gap)} while it switches`,
          detail: `Every request through it fails for that long, however big the standby is. AWS gives a Multi-AZ failover as typically under 35 seconds for a DB cluster and one to two minutes for a DB instance.`,
          fix: 'Decide whether that gap is acceptable, and put a cache in front if the reads can ride it out.',
        });
      }
    }

    /* ---- an autoscaler with nowhere to go ---- */
    if (n.kind === 'autoscaler') {
      const min = n.config.minCapacity;
      const max = n.config.maxCapacity;
      // Any line out of an autoscaler is a control line: the engine reads it so
      // whether or not the flag is set (see ComponentBehaviour.controlsTarget).
      const targets = t.edges
        .filter((e) => e.from === n.id)
        .map((e) => byId.get(e.to))
        .filter((x): x is SimNode => x !== undefined);
      if (targets.length === 0) {
        out.push({
          id: `autoscaler-no-target:${n.id}`,
          rule: 'autoscaler-no-target',
          severity: 'medium',
          pillar: 'Performance efficiency',
          nodeIds: [n.id],
          title: `${n.label} is not joined to anything to scale`,
          detail:
            'An autoscaler resizes the one part its line points at. With no line it watches nothing and changes nothing, however high the load goes.',
          fix: 'Draw a line from it to the server, worker, database or cache it should resize.',
          recipe: 'autoscaling',
        });
      }
      for (const target of targets) {
        if (behaviourFor(target.kind).scaleField !== undefined) continue;
        out.push({
          id: `autoscaler-unscalable-target:${n.id}:${target.id}`,
          rule: 'autoscaler-unscalable-target',
          severity: 'medium',
          pillar: 'Performance efficiency',
          nodeIds: [n.id, target.id],
          title: `${target.label} has no copies for ${n.label} to add`,
          detail:
            'It reads the load correctly and never moves a thing, because this kind of part is one managed service, not a fleet of machines.',
          fix: 'Point it at a server, worker, database or cache instead.',
          recipe: 'autoscaling',
        });
      }
      if (min !== undefined && max !== undefined && min >= max) {
        out.push({
          id: `autoscaler-no-room:${n.id}`,
          rule: 'autoscaler-no-room',
          severity: 'medium',
          pillar: 'Performance efficiency',
          nodeIds: [n.id, ...targets.map((x) => x.id)],
          title: `${n.label} cannot scale: its floor is ${min} and its ceiling ${max}`,
          detail:
            'A group whose smallest size is its largest size is a fixed fleet with extra steps. Making it faster changes nothing; the ceiling is the capacity.',
          fix: 'Set the most it may run above the load you expect, as in "Raise the ceiling".',
        });
      }
    }

    /* ---- messages with nowhere to go ---- */
    if (n.kind === 'writebehind') {
      out.push({
        id: `write-behind:${n.id}`,
        rule: 'write-behind',
        severity: 'info',
        pillar: 'Reliability',
        nodeIds: [n.id],
        title: `${n.label} says "saved" before the data is safe`,
        detail:
          'Anything that goes wrong between the answer and the write is silent: the error rate stays clean while writes disappear. "Can you break it?" counts the ones that vanish.',
        fix: 'Give the buffered writes room to wait for the store, and watch lost writes, not the error rate.',
      });
    }
  }

  /* ---- a request sent to something that takes none ---- */
  for (const e of t.edges) {
    const to = byId.get(e.to);
    const from = byId.get(e.from);
    if (!to || !from || (to.kind !== 'autoscaler' && to.kind !== 'cron')) continue;
    out.push({
      id: `wired-into-source:${e.id}`,
      rule: 'wired-into-source',
      severity: 'high',
      pillar: 'Reliability',
      nodeIds: [from.id, to.id],
      title: `${from.label} sends requests to ${to.label}, which takes none`,
      detail:
        to.kind === 'cron'
          ? `${to.label} only starts work on a schedule. Every request sent into it fails with nowhere to go.`
          : `${to.label} only resizes the part it is joined to. Every request sent into it fails with nowhere to go.`,
      fix:
        to.kind === 'cron'
          ? 'Delete the line, and draw one out of it to what it should start.'
          : 'Delete the line, and draw one from the autoscaler to the part it should resize.',
      recipe: to.kind === 'autoscaler' ? 'autoscaling' : undefined,
    });
  }

  /* ---- a queue nobody reads ---- */
  for (const q of t.nodes.filter((n) => n.kind === 'queue')) {
    const drained = (kids.get(q.id) ?? []).length > 0;
    const pulled = t.edges.some((e) => {
      const other =
        e.from === q.id ? byId.get(e.to) : e.to === q.id ? byId.get(e.from) : undefined;
      return other !== undefined && behaviourFor(other.kind).pullsFromQueues === true;
    });
    const fed = t.edges.some((e) => e.to === q.id);
    if (drained || pulled || !fed) continue;
    out.push({
      id: `queue-no-consumer:${q.id}`,
      rule: 'queue-no-consumer',
      severity: 'medium',
      pillar: 'Reliability',
      nodeIds: [q.id],
      title: `${q.label} is filled and never emptied`,
      detail: `Nothing reads from it, so work goes in and stays. The error rate looks clean while it fills; once its ${q.config.queueLimit.toLocaleString('en-US')} places are taken, new work is turned away.`,
      fix: 'Join a worker to it, so something takes the work off.',
      recipe: 'queue-worker',
    });
  }

  /* ---- a queue with no dead-letter queue ---- */
  const queues = t.nodes.filter((n) => n.kind === 'queue');
  if (queues.length > 0 && !t.nodes.some((n) => n.kind === 'retryqueue')) {
    out.push({
      id: 'queue-without-dead-letter',
      rule: 'queue-without-dead-letter',
      severity: 'info',
      pillar: 'Reliability',
      nodeIds: queues.map((q) => q.id),
      title: 'No dead-letter queue',
      detail:
        'A message that keeps failing has nowhere to be set aside, so it is retried or lost without anyone being told. AWS recommends a dead-letter queue for SQS and an alarm on how many messages are waiting in it.',
      fix: 'Use a Retry queue (SQS dead-letter queue) for the work that can fail.',
    });
  }

  /* ---- parts wired to nothing ---- */
  const touched = new Set<string>();
  for (const e of t.edges) {
    touched.add(e.from);
    touched.add(e.to);
  }
  for (const n of t.nodes) {
    if (n.kind === 'autoscaler' || touched.has(n.id)) continue;
    if (t.nodes.length < 2) continue;
    out.push({
      id: `disconnected:${n.id}`,
      rule: 'disconnected',
      severity: 'info',
      pillar: 'Operational excellence',
      nodeIds: [n.id],
      title: `${n.label} is not connected to anything`,
      detail: 'It receives no requests and sends none, so it does nothing in the run.',
      fix: 'Wire it in, or remove it so the picture matches the system.',
    });
  }

  return out.sort(
    (a, b) => RANK[a.severity] - RANK[b.severity] || a.id.localeCompare(b.id),
  );
}
