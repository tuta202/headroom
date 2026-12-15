import { describe, expect, it } from 'vitest';
import { Engine } from './engine';
import { makeNode } from './presets';
import type { SimEdge, Topology } from './types';

const edge = (from: string, to: string): SimEdge => ({
  id: `${from}>${to}`,
  from,
  to,
  weight: 1,
});
const node = (kind: Parameters<typeof makeNode>[0], id: string, x: number) => ({
  ...makeNode(kind, x, 0),
  id,
});

function build(healthCheckMs?: number): Engine {
  const client = node('client', 'client', 0);
  client.config = { ...client.config, rps: 100 };
  const lb = node('lb', 'lb', 1);
  if (healthCheckMs !== undefined) lb.config = { ...lb.config, healthCheckMs };
  const topology: Topology = {
    nodes: [client, lb, node('service', 'a', 2), node('service', 'b', 2)],
    edges: [edge('client', 'lb'), edge('lb', 'a'), edge('lb', 'b')],
  };
  return new Engine(topology, 42);
}

const run = (e: Engine, s: number) => {
  for (let i = 0; i < s * 60; i++) e.advance(1000 / 60);
};

describe('lb health check', () => {
  it('without a health check, traffic keeps going to a crashed target', () => {
    const e = build();
    run(e, 10);
    e.injectFailure('a', 'crash');
    run(e, 20);
    expect(e.snapshot().system.errorRate).toBeGreaterThan(0.5);
  });

  it('keeps failing until the check notices, then recovers', () => {
    const e = build(5000);
    run(e, 10);
    e.injectFailure('a', 'crash');
    run(e, 3);
    const during = e.snapshot();
    expect(during.nodes.a.totalFailed).toBeGreaterThan(0);
    const failedAtDetect = (run(e, 3), e.snapshot().nodes.a.totalFailed);
    run(e, 10);
    const after = e.snapshot();
    // Once ejected, nothing more is sent to the dead target.
    expect(after.nodes.a.totalFailed).toBe(failedAtDetect);
    expect(after.system.errorRate).toBeLessThan(0.2);
    expect(after.system.goodputRps).toBeGreaterThan(80);
  });

  it('brings the target back once it recovers', () => {
    const e = build(2000);
    run(e, 5);
    e.injectFailure('a', 'crash');
    run(e, 10);
    e.clearFailure('a');
    // snapshot() hands back one object that is updated in place, so read the
    // number out before running on.
    const before = e.snapshot().nodes.a.totalCompleted;
    run(e, 10);
    expect(e.snapshot().nodes.a.totalCompleted - before).toBeGreaterThan(100);
  });

  it('still routes somewhere when every target is down (fails open)', () => {
    const e = build(1000);
    run(e, 5);
    e.injectFailure('a', 'crash');
    e.injectFailure('b', 'crash');
    run(e, 10);
    const n = e.snapshot();
    expect(n.nodes.a.totalFailed + n.nodes.b.totalFailed).toBeGreaterThan(0);
  });
});
