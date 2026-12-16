import { describe, expect, it } from 'vitest';
import { AWS } from '../content/vendors/aws';
import { PRESETS } from '../sim/presets';
import type { SimNode, Topology } from '../sim/types';
import { capacityReport } from './capacity';
import { estimateSize, priceDesign, summarise, survivesZoneLoss } from './capacityCost';

/*
 * What a price rests on. A size the reader chose is the price; one they did
 * not is an estimate and says so; a part with nothing to price it by is left
 * out and named, never given a figure.
 */

const topo = (id: string): Topology =>
  structuredClone(PRESETS.find((p) => p.id === id)!.topology);

const server = (capacity: number): SimNode => {
  const n = topo('multi-az').nodes.find((x) => x.id === 'server-a')!;
  return { ...n, config: { ...n.config, capacity } };
};

describe('estimating a size', () => {
  it('takes the smallest size with at least as many slots', () => {
    const small = estimateSize(server(2), AWS);
    const big = estimateSize(server(8), AWS);
    expect(small).not.toBeNull();
    expect(big).not.toBeNull();
    expect(big!.pricePerHour!).toBeGreaterThanOrEqual(small!.pricePerHour!);
    expect(small!.name).not.toContain(' x ');
  });

  it('prices more slots than any size has as copies of the largest, not as one', () => {
    const one = estimateSize(server(8), AWS)!;
    const many = estimateSize(server(32), AWS)!;
    expect(many.name).toMatch(/^\d+ x /);
    expect(many.pricePerHour!).toBeGreaterThan(one.pricePerHour! * 2);
  });
});

describe('pricing a design', () => {
  const t = topo('multi-az');
  const served = { 'server-a': 150, 'server-b': 150, db: 300 };

  it('estimates what was not chosen and lists it', () => {
    const p = priceDesign(t.nodes, AWS, () => null, served);
    expect(p.estimated.map((e) => e.label)).toContain('Database');
    expect(p.cost.perMonth).toBeGreaterThan(0);
  });

  it('uses a size the reader chose, and does not call it an estimate', () => {
    const sizes = AWS.kinds.service!.sizes!;
    const chosen = sizes[0]!.name;
    const p = priceDesign(
      t.nodes,
      AWS,
      (n) => (n.id === 'server-a' ? chosen : null),
      served,
    );
    expect(p.estimated.map((e) => e.label)).not.toContain('Server in zone a');
    expect(p.cost.nodes.find((n) => n.nodeId === 'server-a')?.sizeName).toBe(chosen);
  });

  it('names what it left out instead of guessing a price', () => {
    const graph = { ...t.nodes[1]!, id: 'g', kind: 'graphdb' as const, label: 'Graph' };
    const p = priceDesign([...t.nodes, graph], AWS, () => null, served);
    expect(p.cost.unpriced).toContain('Graph');
  });
});

describe('the cost of surviving a zone', () => {
  it('costs more to have two zones and buys a design that survives losing one', () => {
    const two = topo('multi-az');
    const one: Topology = {
      ...structuredClone(two),
      nodes: two.nodes.filter((n) => n.id !== 'server-b'),
      edges: two.edges.filter((e) => e.from !== 'server-b' && e.to !== 'server-b'),
      annotations: (two.annotations ?? []).filter((a) => a.id !== 'maz-sec-b'),
    };
    const rTwo = capacityReport(two);
    const rOne = capacityReport(one);
    const run = <R>(g: Generator<unknown, R, void>): R => {
      for (;;) {
        const s = g.next();
        if (s.done) return s.value;
      }
    };
    const a = run(rTwo);
    const b = run(rOne);
    const sa = summarise(
      'two',
      a,
      priceDesign(two.nodes, AWS, () => null, a.servedAtOffered),
    );
    const sb = summarise(
      'one',
      b,
      priceDesign(one.nodes, AWS, () => null, b.servedAtOffered),
    );
    expect(sa.perMonth).toBeGreaterThan(sb.perMonth);
    expect(survivesZoneLoss(a)).toBe(true);
    expect(survivesZoneLoss(b)).toBe(false);
    expect(sb.perThousandRpsSurviving).toBeNull();
    expect(sa.perThousandRpsSurviving).not.toBeNull();
  });
});

describe('the cost of the capacity, at the limit', () => {
  const run = <R>(g: Generator<unknown, R, void>): R => {
    for (;;) {
      const s = g.next();
      if (s.done) return s.value;
    }
  };

  it('keeps what each part was doing at the load it can take', () => {
    const t = topo('multi-az');
    const r = run(capacityReport(t));
    const usage = r.healthy.usage!;
    expect(usage).toBeDefined();
    // The balancer is finishing about as much as the limit says it takes.
    expect(usage.rates['alb']).toBeGreaterThan(r.healthy.rps * 0.9);
    expect(usage.rates['alb']).toBeGreaterThan(r.servedAtOffered['alb']!);
  });

  it('prices a thousand requests a second at the limit, not at the load offered', () => {
    const t = topo('multi-az');
    const r = run(capacityReport(t));
    const offered = priceDesign(t.nodes, AWS, () => null, r.servedAtOffered);
    const limit = priceDesign(t.nodes, AWS, () => null, r.healthy.usage!.rates, {
      busy: r.healthy.usage!.busy,
    });
    // Running at the limit costs more than at the offered load, because the
    // balancer's capacity units follow the load.
    expect(limit.cost.perMonth).toBeGreaterThan(offered.cost.perMonth);
    const at = summarise('at', r, offered, { healthy: limit });
    const without = summarise('without', r, offered);
    expect(at.perThousandRps!).toBeCloseTo(
      limit.cost.perMonth / (r.healthy.rps / 1000),
      6,
    );
    expect(at.perThousandRps!).toBeGreaterThan(without.perThousandRps!);
    // The headline month is still the offered load.
    expect(at.perMonth).toBe(offered.cost.perMonth);
  });
});
