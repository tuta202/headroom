import { describe, expect, it } from 'vitest';
import { Engine } from './engine';
import { PRESETS } from './presets';
import { examplesUsing, usuallyReceivesFrom, usuallySendsTo } from '../learn/wiring';
import type { Topology } from './types';

/* The edge compute example says what it says because it was run. */

const edgeWith = (t: Topology, patch: Record<string, number>): Topology => ({
  ...t,
  nodes: t.nodes.map((n) =>
    n.id === 'edge' ? { ...n, config: { ...n.config, ...patch } } : n,
  ),
});

describe('the edge compute example', () => {
  const t = PRESETS.find((p) => p.id === 'edge-compute')!.topology;

  const SEEDS = [1, 2, 3];
  const play2 = (x: Topology, sec: number, seed: number) => {
    const e = new Engine(structuredClone(x), seed);
    for (let i = 0; i < sec * 60; i++) e.advance(1000 / 60);
    return e.snapshot();
  };

  it('keeps the origin under its ceiling, on every seed and at every length of run', () => {
    for (const seed of SEEDS)
      for (const sec of [20, 40, 60]) {
        const s = play2(t, sec, seed);
        expect(s.system.errorRate, `seed ${seed} at ${sec}s`).toBeLessThan(0.005);
        // about 60% never reach the origin, and what is left is well under what it can take
        expect(s.nodes.origin!.arrivalRate).toBeLessThan(
          s.nodes.edge!.arrivalRate * 0.5,
        );
        expect(s.nodes.origin!.arrivalRate).toBeLessThan(150);
      }
  });

  it('fails about a third of requests with no share, and with a function over its CPU budget', () => {
    for (const seed of SEEDS) {
      const none = play2(edgeWith(t, { edgeShare: 0 }), 40, seed);
      expect(none.system.errorRate, `seed ${seed}`).toBeGreaterThan(0.2);
      expect(none.system.errorRate, `seed ${seed}`).toBeLessThan(0.5);
      const slow = play2(edgeWith(t, { serviceMs: 4 }), 40, seed);
      expect(slow.system.errorRate, `seed ${seed}`).toBeGreaterThan(0.25);
    }
  });

  it('gives the wiring hints something to count from', () => {
    expect(examplesUsing('edgecompute')).toBe(1);
    expect(usuallySendsTo('edgecompute')).toContain('service');
    expect(usuallyReceivesFrom('edgecompute')).toContain('client');
  });
});
