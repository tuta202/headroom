import { describe, expect, it } from 'vitest';
import { PRESETS } from '../sim/presets';
import type { SimEdge, Topology } from '../sim/types';
import {
  capacityReport,
  findLimit,
  headroom,
  noticeTime,
  offeredLoad,
  weakestZone,
  zonesOf,
  type CapacityReport,
  type Limit,
} from './capacity';

/*
 * The search is only worth trusting if the number it returns is the edge:
 * the design meets the objective there and misses it a little above. These
 * tests hold it to that, on designs whose answer can be reasoned about, and
 * to the properties a reader relies on (same answer twice, a zone loss never
 * adds room, a dead zone behind a blind balancer has no safe load).
 */

const topo = (id: string): Topology =>
  structuredClone(PRESETS.find((p) => p.id === id)!.topology);

function drain<T, R>(gen: Generator<T, R, void>): R {
  for (;;) {
    const step = gen.next();
    if (step.done) return step.value;
  }
}

const limitOf = (t: Topology): Limit => drain(findLimit(t));
const reportOf = (t: Topology): CapacityReport => drain(capacityReport(t));

const withHealthCheck = (t: Topology, ms: number): Topology => ({
  ...t,
  nodes: t.nodes.map((n) =>
    n.kind === 'lb' ? { ...n, config: { ...n.config, healthCheckMs: ms } } : n,
  ),
});

/** Remove one node and the edges that touched it. */
const without = (t: Topology, id: string): Topology => ({
  ...t,
  nodes: t.nodes.filter((n) => n.id !== id),
  edges: t.edges.filter((e: SimEdge) => e.from !== id && e.to !== id),
  annotations: (t.annotations ?? []).filter((a) => a.id !== 'maz-sec-b'),
});

describe('finding the limit of one design', () => {
  it('returns the edge: it meets the objective there and misses a little above', () => {
    const t = topo('single-server');
    const l = limitOf(t);
    expect(l.status).toBe('found');
    const passing = l.probes.filter((p) => p.passed).map((p) => p.rps);
    const failing = l.probes.filter((p) => !p.passed).map((p) => p.rps);
    // The answer is within a few percent of the highest probe that passed,
    // and every probe above it that was tried missed.
    const best = Math.max(...passing);
    expect(l.rps).toBeGreaterThan(best * 0.97);
    expect(l.rps).toBeLessThanOrEqual(best * 1.0001);
    expect(Math.min(...failing)).toBeGreaterThan(l.rps);
    expect(Math.min(...failing) / l.rps).toBeLessThan(1.1);
  });

  it('gives the same answer twice', () => {
    const a = limitOf(topo('load-balanced'));
    const b = limitOf(topo('load-balanced'));
    expect(b.rps).toBe(a.rps);
    expect(b.probes.map((p) => p.rps)).toEqual(a.probes.map((p) => p.rps));
  });

  it('keeps the system as it stood at the load that missed, to name the part', () => {
    const l = limitOf(topo('single-server'));
    expect(l.failedAt).not.toBeNull();
    expect(l.failedAt!.rps).toBeGreaterThan(l.rps);
  });

  it('can take more than the design is offered when it has room', () => {
    const t = topo('load-balanced');
    const l = limitOf(t);
    expect(headroom(l.rps, offeredLoad(t))).toBeGreaterThan(0);
  });

  it('reports no safe load rather than zero when even a trickle misses', () => {
    // An objective no design can meet: 0% failures in 1ms.
    const l = drain(findLimit(topo('single-server'), { p99Ms: 1, errorPct: 0 }));
    expect(l.status).toBe('none');
    expect(l.rps).toBe(0);
  });
});

describe('losing a zone', () => {
  const t = topo('multi-az');
  const report = reportOf(t);

  it('finds the zones from the sections that hold something that can fail', () => {
    expect(zonesOf(t).map((z) => z.label)).toEqual([
      'Availability zone a',
      'Availability zone b',
    ]);
  });

  it('never gains room by losing a zone', () => {
    for (const z of report.zones) {
      expect(z.limit.rps).toBeLessThanOrEqual(report.healthy.rps);
    }
  });

  it('keeps about one server of room, because the other zone is carrying everything', () => {
    // Each server takes about 400 rps on its own; both together about 600
    // under the objective. Down a zone, one is left.
    expect(report.healthy.rps).toBeGreaterThan(500);
    const z = weakestZone(report);
    expect(z?.limit.status).toBe('found');
    expect(z?.limit.rps).toBeGreaterThan(330);
    expect(z?.limit.rps).toBeLessThan(470);
  });

  it('says how long requests fail while the balancer notices, from its setting', () => {
    expect(report.zones.every((z) => z.noticeMs === 20_000)).toBe(true);
    const down = new Set(['server-a']);
    expect(noticeTime(withHealthCheck(t, 5000), down)).toBe(5000);
  });

  it('has almost no safe load behind a balancer that never notices', () => {
    // With no health check the balancer keeps picking the idlest target, and a
    // dead one is always idle. At a trickle the two tie and the first listed
    // wins, so the zone that holds the second one keeps a sliver of room.
    const blind = reportOf(withHealthCheck(t, 0));
    const healthy = blind.healthy.rps;
    for (const z of blind.zones) {
      expect(z.noticeMs).toBeNull();
      expect(z.limit.status === 'none' || z.limit.rps < healthy * 0.1).toBe(true);
    }
    expect(blind.zones.some((z) => z.limit.status === 'none')).toBe(true);
  });

  it('shows a design with one server cannot lose it', () => {
    const one = without(t, 'server-b');
    const r = reportOf(one);
    const zone = r.zones.find((z) => z.nodeIds.includes('server-a'));
    expect(zone?.limit.status).toBe('none');
  });

  it('takes the database failover time from the switch', () => {
    const r = reportOf(topo('multi-az-database'));
    const primary = r.zones.find((z) => z.nodeIds.includes('db-a'));
    expect(primary?.noticeMs).toBe(30_000);
    // The standby is as big as the primary, so a switch loses no room.
    expect(primary?.limit.rps).toBeGreaterThan(r.healthy.rps * 0.9);
  });
});
