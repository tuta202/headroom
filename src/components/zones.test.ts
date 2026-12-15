import { describe, expect, it } from 'vitest';
import { makeSection } from '../sim/annotations';
import { Engine } from '../sim/engine';
import { makeNode } from '../sim/presets';
import type { SimEdge, SimNode, Topology } from '../sim/types';
import {
  engineZoneFaults,
  failZone as failZoneOn,
  healZone as healZoneOn,
  nodesInSection,
  zoneIsDown as zoneIsDownOn,
} from './zones';

const failZone = (e: Engine, n: SimNode[], s: Parameters<typeof failZoneOn>[2]) =>
  failZoneOn(engineZoneFaults(e), n, s);
const healZone = (e: Engine, n: SimNode[], s: Parameters<typeof failZoneOn>[2]) =>
  healZoneOn(engineZoneFaults(e), n, s);
const zoneIsDown = (e: Engine, n: SimNode[], s: Parameters<typeof failZoneOn>[2]) =>
  zoneIsDownOn(engineZoneFaults(e), n, s);

const edge = (from: string, to: string): SimEdge => ({
  id: `${from}>${to}`,
  from,
  to,
  weight: 1,
});
const at = (
  kind: Parameters<typeof makeNode>[0],
  id: string,
  x: number,
  y: number,
): SimNode => ({
  ...makeNode(kind, x, y),
  id,
});

// ALB in front of one server per zone, both servers backed by one database.
function build(healthCheckMs: number) {
  const client = at('client', 'client', 0, 150);
  client.config = { ...client.config, rps: 100 };
  const lb = at('lb', 'alb', 250, 150);
  lb.config = { ...lb.config, healthCheckMs };
  const nodes = [
    client,
    lb,
    at('service', 'a', 600, 20),
    at('service', 'b', 600, 300),
    at('db', 'db', 900, 150),
  ];
  const zoneA = makeSection(560, 0, 300, 200, 'AZ a');
  const zoneB = makeSection(560, 260, 300, 200, 'AZ b');
  const topology: Topology = {
    nodes,
    edges: [
      edge('client', 'alb'),
      edge('alb', 'a'),
      edge('alb', 'b'),
      edge('a', 'db'),
      edge('b', 'db'),
    ],
    annotations: [zoneA, zoneB],
  };
  return { engine: new Engine(topology, 42), nodes, zoneA, zoneB };
}
const run = (e: Engine, s: number) => {
  for (let i = 0; i < s * 60; i++) e.advance(1000 / 60);
};

describe('zones are sections', () => {
  it('a node belongs to the section its centre is in', () => {
    const { nodes, zoneA, zoneB } = build(0);
    expect(nodesInSection(nodes, zoneA).map((n) => n.id)).toEqual(['a']);
    expect(nodesInSection(nodes, zoneB).map((n) => n.id)).toEqual(['b']);
  });

  it('failing a zone crashes what is inside it and nothing else', () => {
    const { engine, nodes, zoneA } = build(0);
    run(engine, 2);
    expect(failZone(engine, nodes, zoneA)).toEqual(['a']);
    expect(engine.isCrashed('a')).toBe(true);
    expect(engine.isCrashed('b')).toBe(false);
    expect(zoneIsDown(engine, nodes, zoneA)).toBe(true);
    expect(healZone(engine, nodes, zoneA)).toEqual(['a']);
    expect(engine.isCrashed('a')).toBe(false);
  });

  it('never crashes the client even if it sits inside a zone', () => {
    const { engine, nodes } = build(0);
    const wide = makeSection(-50, -50, 2000, 2000, 'everything');
    failZone(engine, nodes, wide);
    expect(engine.isCrashed('client')).toBe(false);
  });
});

describe('losing a zone behind an ALB', () => {
  const survive = (healthCheckMs: number) => {
    const { engine, nodes, zoneA } = build(healthCheckMs);
    run(engine, 10);
    failZone(engine, nodes, zoneA);
    run(engine, 30);
    const s = engine.snapshot();
    return { err: s.system.errorRate, goodput: s.system.goodputRps };
  };

  it('is a full outage on half the traffic until the health check notices', () => {
    expect(survive(0).err).toBeGreaterThan(0.4);
  });

  it('is a short blip with a health check, then the other zone carries it', () => {
    const r = survive(10_000);
    expect(r.err).toBeLessThan(0.05);
    expect(r.goodput).toBeGreaterThan(90);
  });
});
