import { describe, expect, it } from 'vitest';
import { Engine } from '../sim/engine';
import { defaultConfig } from '../sim/presets';
import type { NodeConfig, SimNode, Topology, TrafficPattern } from '../sim/types';
import {
  SLOW_FACTOR,
  capacityReport,
  patternFactors,
  shapeOf,
  slowCandidates,
  withSlow,
} from './capacity';

const node = (
  id: string,
  kind: SimNode['kind'],
  over: Partial<NodeConfig> = {},
): SimNode => ({
  id,
  kind,
  label: id,
  x: 0,
  y: 0,
  config: { ...defaultConfig(kind), ...over },
});

/** The engine's own answer: the rate a client offers, sampled over one cycle. */
function sampled(pattern: TrafficPattern, base: number) {
  const config = {
    ...defaultConfig('client'),
    rps: base,
    traffic: pattern,
    trafficPeriodS: 100,
  };
  const topology: Topology = { nodes: [node('c', 'client', config)], edges: [] };
  const engine = new Engine(topology, 1);
  let peak = 0;
  let sum = 0;
  let n = 0;
  for (let t = 0; t < 100_000; t += 100) {
    engine.advance(100);
    const r = engine.effectiveRps({ config } as never);
    peak = Math.max(peak, r);
    sum += r;
    n++;
  }
  return { peak: peak / base, mean: sum / n / base };
}

describe('the traffic shape written here matches the engine', () => {
  for (const pattern of ['steady', 'spike', 'diurnal', 'bursty', 'herd'] as const) {
    it(`${pattern}: peak and average`, () => {
      const want = sampled(pattern, 100);
      const got = patternFactors(pattern);
      expect(got.peak).toBeCloseTo(want.peak, 1);
      expect(got.mean).toBeCloseTo(want.mean, 1);
    });
  }

  it('adds the clients up', () => {
    const t: Topology = {
      nodes: [
        node('a', 'client', { rps: 100, traffic: 'diurnal' }),
        node('b', 'client', { rps: 50, traffic: 'steady' }),
      ],
      edges: [],
    };
    const s = shapeOf(t);
    expect(s.baselineRps).toBe(150);
    expect(s.peakRps).toBe(250);
    expect(s.meanRps).toBeCloseTo(100 * 1.125 + 50, 9);
    expect(s.varies).toBe(true);
    expect(
      shapeOf({ nodes: [node('c', 'client', { rps: 10 })], edges: [] }).varies,
    ).toBe(false);
  });
});

describe('a slow dependency', () => {
  const chain: Topology = {
    nodes: [
      node('c', 'client', { rps: 40 }),
      node('app', 'service', { capacity: 8, serviceMs: 20 }),
      node('db', 'db', { capacity: 8, serviceMs: 20 }),
    ],
    edges: [
      { id: 'e1', from: 'c', to: 'app', weight: 1 },
      { id: 'e2', from: 'app', to: 'db', weight: 1 },
    ],
  };

  it('slows only the end of a path, one group a kind', () => {
    const groups = slowCandidates(chain);
    expect(groups.map((g) => g.kind)).toEqual(['db']);
    expect(withSlow(chain, groups[0]!.nodes).faults).toEqual([
      {
        atMs: 0,
        action: 'inject',
        nodeId: 'db',
        kind: 'slow',
        opts: { factor: SLOW_FACTOR },
      },
    ]);
  });

  it('is part of the report, and takes away load a slower dependency cannot carry', () => {
    const gen = capacityReport(chain, undefined, {
      warmupS: 5,
      windowS: 10,
      rounds: 3,
    });
    let step = gen.next();
    while (!step.done) step = gen.next();
    const report = step.value;
    expect(report.slow).toHaveLength(1);
    const slow = report.slow![0]!;
    expect(slow.kind).toBe('db');
    expect(slow.limit.rps).toBeLessThan(report.healthy.rps);
    expect(report.shape).toMatchObject({ baselineRps: 40, varies: false });
  });
});
