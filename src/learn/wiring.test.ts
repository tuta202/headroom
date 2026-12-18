import { describe, expect, it } from 'vitest';
import { Engine } from '../sim/engine';
import { PRESETS, makeNode } from '../sim/presets';
import type { NodeKind, SimNode, Topology } from '../sim/types';
import { usuallyReceivesFrom, usuallySendsTo, wiringBetween } from './wiring';

/*
 * What the wiring hints claim, held to what the examples contain and to what
 * the simulator does. The two "breaks" and "idle" verdicts are each played.
 */

const node = (
  kind: NodeKind,
  id: string,
  x: number,
  patch: Partial<SimNode['config']> = {},
): SimNode => {
  const n = { ...makeNode(kind, x, 200), id };
  n.config = { ...n.config, ...patch };
  return n;
};
const e = (from: string, to: string) => ({ id: `${from}->${to}`, from, to, weight: 1 });
const play = (t: Topology, s = 15) => {
  const g = new Engine(t, 3);
  for (let i = 0; i < s * 60; i++) g.advance(1000 / 60);
  return g.snapshot();
};

describe('what a pair of kinds comes to', () => {
  it('calls a pair seen when some example wires it, and names the examples', () => {
    const w = wiringBetween('cache', 'db');
    expect(w.fit).toBe('seen');
    expect(w.why).toMatch(/Cache to Database is wired in \d+ examples?, such as "/);
    // the claim is checkable: an example really has it
    const named = /"([^"]+)"/.exec(w.why)![1]!;
    const p = PRESETS.find((x) => x.name === named)!;
    const kinds = new Map(p.topology.nodes.map((n) => [n.id, n.kind]));
    expect(
      p.topology.edges.some(
        (x) => kinds.get(x.from) === 'cache' && kinds.get(x.to) === 'db',
      ),
    ).toBe(true);
  });

  it('says so, and does not forbid it, for a pair no example wires', () => {
    const w = wiringBetween('cdn', 'queue');
    expect(w.fit).toBe('unseen');
    expect(w.why).toMatch(/It will run/);
  });

  it('every wire in every example is seen or one of the two called-out cases', () => {
    for (const p of PRESETS) {
      const kinds = new Map(p.topology.nodes.map((n) => [n.id, n.kind]));
      for (const x of p.topology.edges) {
        const fit = wiringBetween(kinds.get(x.from)!, kinds.get(x.to)!).fit;
        expect(['seen'], `${p.id} ${x.id}`).toContain(fit);
      }
    }
  });

  it('breaks: requests sent to an autoscaler all fail with nowhere to go', () => {
    expect(wiringBetween('service', 'autoscaler').fit).toBe('breaks');
    const s = play({
      nodes: [
        node('client', 'c', 0, { rps: 50 }),
        node('autoscaler', 'x', 200),
        node('service', 'a', 400),
      ],
      edges: [e('c', 'x'), e('x', 'a')],
    });
    expect(s.system.errorRate).toBeGreaterThan(0.99);
    expect(s.failuresByReason['no-route']).toBeGreaterThan(0);
  });

  it('idle: an autoscaler on a part with no copies changes nothing; on a server it is fine', () => {
    expect(wiringBetween('autoscaler', 'objectstore').fit).toBe('idle');
    expect(wiringBetween('autoscaler', 'service').fit).toBe('seen');
    const s = play(
      {
        nodes: [
          node('client', 'c', 0, { rps: 5000 }),
          node('objectstore', 'o', 200),
          node('autoscaler', 'x', 200),
        ],
        edges: [e('c', 'o'), { ...e('x', 'o'), control: true }],
      },
      20,
    );
    expect(s.nodes.x!.watchedUnscalable).toBe(true);
  });

  it('breaks: requests sent to a cron job all fail with nowhere to go', () => {
    expect(wiringBetween('service', 'cron').fit).toBe('breaks');
    const s = play({
      nodes: [
        node('client', 'c', 0, { rps: 50 }),
        node('cron', 'x', 200),
        node('service', 'a', 400),
      ],
      edges: [e('c', 'x'), e('x', 'a')],
    });
    expect(s.system.errorRate).toBeGreaterThan(0.99);
    expect(s.failuresByReason['no-route']).toBeGreaterThan(0);
  });

  it('a client can take a wire (it serves it), so that is not called broken', () => {
    expect(wiringBetween('service', 'client').fit).not.toBe('breaks');
    const s = play({
      nodes: [
        node('client', 'c', 0, { rps: 50 }),
        node('service', 'a', 200, { capacity: 8, serviceMs: 10 }),
        node('client', 'c2', 400, { rps: 0 }),
      ],
      edges: [e('c', 'a'), e('a', 'c2')],
    });
    expect(s.system.errorRate).toBe(0);
  });
});

describe('what a part is usually wired to', () => {
  it('lists the neighbours the examples really give a database and a cache', () => {
    expect(usuallyReceivesFrom('db')).toContain('service');
    expect(usuallySendsTo('service')).toContain('db');
    expect(usuallyReceivesFrom('cache')).toContain('service');
    expect(usuallySendsTo('client')).toContain('service');
    expect(usuallyReceivesFrom('client')).not.toContain('autoscaler');
  });
  it('has neighbours for every kind the recipes talk about', () => {
    for (const k of [
      'db',
      'queue',
      'cdn',
      'ratelimiter',
      'breaker',
      'autoscaler',
      'replica',
    ] as const) {
      expect(
        usuallyReceivesFrom(k, 10).length + usuallySendsTo(k, 10).length,
        k,
      ).toBeGreaterThan(0);
    }
  });
  it('never returns more than asked', () => {
    expect(usuallySendsTo('service', 2).length).toBeLessThanOrEqual(2);
  });
});
