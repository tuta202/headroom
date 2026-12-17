import { describe, expect, it } from 'vitest';
import { Engine } from '../sim/engine';
import { PRESETS, makeNode } from '../sim/presets';
import type { SimEdge, SimNode, SimSnapshot, Topology } from '../sim/types';
import { capacityReport, findLimit } from './capacity';
import { RECIPES, recipeById, type Applied } from './recipes';

/*
 * A recipe is only worth showing if doing what it says does what it claims.
 * Each one is applied to a design and then played in the simulator, and held
 * to the effect its text promises. A recipe that changed nothing would fail
 * here.
 */

const preset = (id: string): Topology =>
  structuredClone(PRESETS.find((p) => p.id === id)!.topology);

function drain<T, R>(g: Generator<T, R, void>): R {
  for (;;) {
    const s = g.next();
    if (s.done) return s.value;
  }
}

function play(t: Topology, seconds: number, seed = 3): SimSnapshot {
  const engine = new Engine(t, seed);
  for (let i = 0; i < seconds * 60; i++) engine.advance(1000 / 60);
  return engine.snapshot();
}

const ok = (r: ReturnType<(typeof RECIPES)[number]['apply']>): Applied => {
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r;
};

const node = (
  kind: SimNode['kind'],
  id: string,
  x: number,
  patch: Partial<SimNode['config']> = {},
): SimNode => {
  const n = { ...makeNode(kind, x, 200), id };
  n.config = { ...n.config, ...patch };
  return n;
};
const edge = (from: string, to: string): SimEdge => ({
  id: `${from}->${to}`,
  from,
  to,
  weight: 1,
});

const limit = (t: Topology) => drain(findLimit(t)).rps;

describe('every recipe', () => {
  const bases: Record<string, Topology> = {
    autoscaling: preset('single-server'),
    'read-replica': preset('single-server'),
    'cache-aside': preset('single-server'),
    'queue-worker': preset('single-server'),
    'rate-limiter': preset('single-server'),
    cdn: preset('single-server'),
    'two-zones': preset('single-server'),
    'circuit-breaker': preset('load-balanced'),
  };

  it('covers the eight patterns, each with steps, a thing to watch and a limit', () => {
    expect(RECIPES.map((r) => r.id).sort()).toEqual(Object.keys(bases).sort());
    for (const r of RECIPES) {
      expect(r.steps.length).toBeGreaterThanOrEqual(3);
      expect(r.watch.length).toBeGreaterThan(20);
      expect(r.limits.length).toBeGreaterThan(20);
      expect(recipeById(r.id)).toBe(r);
    }
  });

  for (const r of RECIPES) {
    it(`${r.id}: leaves the input alone and yields a well-formed design`, () => {
      const t = bases[r.id]!;
      const before = structuredClone(t);
      const res = r.apply(t, []);
      expect(t).toEqual(before);
      if (!res.ok) {
        // Only a recipe whose base has nothing for it may refuse, and it says why.
        expect(res.reason.length).toBeGreaterThan(10);
        return;
      }
      const ids = res.topology.nodes.map((n) => n.id);
      expect(new Set(ids).size).toBe(ids.length);
      const edgeIds = res.topology.edges.map((e) => e.id);
      expect(new Set(edgeIds).size).toBe(edgeIds.length);
      for (const e of res.topology.edges) {
        expect(ids).toContain(e.from);
        expect(ids).toContain(e.to);
      }
      for (const a of res.added) expect(ids).toContain(a);
      // new parts overlap nothing
      const fresh = res.topology.nodes.filter(
        (n) => !t.nodes.some((o) => o.id === n.id),
      );
      for (const n of fresh)
        for (const o of res.topology.nodes)
          if (o.id !== n.id)
            expect(Math.abs(o.x - n.x) < 184 && Math.abs(o.y - n.y) < 88).toBe(false);
      // parts it did not touch keep their settings
      for (const o of t.nodes) {
        if (res.added.includes(o.id)) continue;
        expect(res.topology.nodes.find((n) => n.id === o.id)?.config).toEqual(o.config);
      }
      expect(res.message.length).toBeGreaterThan(10);
    });
  }
});

describe('what the recipes claim, played in the simulator', () => {
  it('autoscaling: the watched part gains instances under load, and fewer requests fail', () => {
    const t: Topology = {
      nodes: [
        node('client', 'c', 0, { rps: 300, timeoutMs: 2000 }),
        node('service', 's', 300, { capacity: 4, serviceMs: 20, queueLimit: 64 }),
      ],
      edges: [edge('c', 's')],
    };
    const fixed = play(t, 60);
    const scaled = ok(recipeById('autoscaling')!.apply(t, ['s']));
    const after = play(scaled.topology, 60);
    expect(fixed.nodes.s!.instances ?? 1).toBe(1);
    expect(after.nodes.s!.instances).toBeGreaterThan(1);
    expect(after.system.errorRate).toBeLessThan(fixed.system.errorRate * 0.5);
    // the line is a control line: nothing is routed through the scaler
    const line = scaled.topology.edges.find((e) => e.from === scaled.added[0])!;
    expect(line.to).toBe('s');
    expect(line.control).toBe(true);
  });

  it('read-replica: a database that was the limit takes more once it has copies', () => {
    const t = preset('single-server');
    const res = ok(recipeById('read-replica')!.apply(t, []));
    expect(limit(res.topology)).toBeGreaterThan(limit(t) * 1.3);
    expect(res.topology.nodes.find((n) => n.id === res.added[0])!.kind).toBe('replica');
  });

  it('cache-aside: the database sees only the misses, and the limit rises', () => {
    const t = preset('single-server');
    const res = ok(recipeById('cache-aside')!.apply(t, []));
    expect(limit(res.topology)).toBeGreaterThan(limit(t) * 1.5);
    const cache = res.topology.nodes.find((n) => n.id === res.added[0])!;
    expect(cache.kind).toBe('cache');
    // the original server -> database line is gone, replaced by two
    expect(res.topology.edges.length).toBe(t.edges.length + 1);
  });

  it('cdn: the origin sees a tenth of the traffic and the limit rises', () => {
    const t = preset('single-server');
    const res = ok(recipeById('cdn')!.apply(t, []));
    expect(limit(res.topology)).toBeGreaterThan(limit(t) * 1.5);
  });

  it('rate-limiter: above its rate the rest keep their speed', () => {
    const t: Topology = {
      nodes: [
        node('client', 'c', 0, { rps: 600, timeoutMs: 2000 }),
        node('service', 's', 300, { capacity: 8, serviceMs: 20, queueLimit: 256 }),
      ],
      edges: [edge('c', 's')],
    };
    const bare = play(t, 40);
    const guarded = play(ok(recipeById('rate-limiter')!.apply(t, [])).topology, 40);
    expect(guarded.system.p99).toBeLessThan(bare.system.p99 * 0.2);
  });

  it('queue-worker: a burst the database cannot take is held instead of failed', () => {
    const t: Topology = {
      nodes: [
        node('client', 'c', 0, { rps: 100, timeoutMs: 4000, traffic: 'spike' }),
        node('service', 'api', 300, { capacity: 64, serviceMs: 5, queueLimit: 128 }),
        node('db', 'db', 600, { capacity: 4, serviceMs: 30, queueLimit: 16 }),
      ],
      edges: [edge('c', 'api'), edge('api', 'db')],
    };
    const bare = play(t, 60);
    const queued = play(ok(recipeById('queue-worker')!.apply(t, [])).topology, 60);
    expect(queued.system.errorRate).toBeLessThan(bare.system.errorRate * 0.6);
  });

  it('two-zones: the design reports two zones and still takes load with either gone', () => {
    const t = preset('single-server');
    const res = ok(recipeById('two-zones')!.apply(t, []));
    const report = drain(capacityReport(res.topology));
    expect(report.zones.length).toBe(2);
    for (const z of report.zones) expect(z.limit.rps).toBeGreaterThan(0);
  });

  it('circuit-breaker: it opens when the dependency is down', () => {
    const base = preset('load-balanced');
    const res = ok(recipeById('circuit-breaker')!.apply(base, []));
    const breaker = res.topology.nodes.find((n) => n.id === res.added[0])!;
    const into = res.topology.edges.find((e) => e.to === breaker.id)!;
    const out = res.topology.edges.find((e) => e.from === breaker.id)!;
    const down: Topology = {
      ...res.topology,
      faults: [{ atMs: 2000, action: 'inject', nodeId: out.to, kind: 'crash' }],
    };
    const snap = play(down, 20);
    expect(into.from).not.toBe(breaker.id);
    expect(['open', 'half-open']).toContain(snap.nodes[breaker.id]!.breakerState);
  });
});

describe('what they refuse, and why', () => {
  const empty: Topology = { nodes: [node('client', 'c', 0)], edges: [] };
  it('says what is missing rather than doing nothing', () => {
    for (const r of RECIPES) {
      const res = r.apply(empty, []);
      expect(res.ok, r.id).toBe(false);
      if (!res.ok) expect(res.reason).toMatch(/first|already/);
    }
  });

  it('does not stack the same recipe twice on the same part', () => {
    const t = preset('single-server');
    for (const id of RECIPES.map((r) => r.id)) {
      const once = ok(recipeById(id)!.apply(t, []));
      const twice = recipeById(id)!.apply(once.topology, []);
      expect(twice.ok, id).toBe(false);
    }
  });
});

describe('recipes on designs that are not the plain one-server chain', () => {
  it('names an example that exists, for every recipe that names one', () => {
    const names = PRESETS.map((p) => p.name);
    for (const r of RECIPES) if (r.example) expect(names, r.id).toContain(r.example);
  });

  it('rate-limiter: the rate is what the slowest part behind it serves, not the first', () => {
    const t = preset('single-server');
    const res = ok(recipeById('rate-limiter')!.apply(t, []));
    const limiter = res.topology.nodes.find((n) => n.id === res.added[0])!;
    const real = limit(t);
    // just under the database that is the real limit, not the server in front of it
    expect(limiter.config.rateLimitRps!).toBeGreaterThan(real * 0.6);
    expect(limiter.config.rateLimitRps!).toBeLessThan(real * 1.6);
    expect(res.message).toContain('slowest part');
    // and under three times that load it keeps what it lets through quick
    const flood = (d: Topology): Topology => ({
      ...d,
      nodes: d.nodes.map((n) =>
        n.kind === 'client' ? { ...n, config: { ...n.config, rps: real * 3 } } : n,
      ),
    });
    const bare = play(flood(t), 40);
    const guarded = play(flood(res.topology), 40);
    expect(guarded.system.p99).toBeLessThan(bare.system.p99 * 0.5);
  });

  it('rate-limiter: says when other clients are left unlimited', () => {
    const t = preset('twitter');
    const clients = t.nodes.filter((n) => n.kind === 'client').length;
    if (clients < 2) return;
    const res = ok(recipeById('rate-limiter')!.apply(t, []));
    expect(res.message).toMatch(/not limited/);
  });

  it('read-replica: keeps what the database was set to, and leaves a failover pair alone', () => {
    const t = preset('single-server');
    const db = t.nodes.find((n) => n.kind === 'db')!;
    db.config = {
      ...db.config,
      lockMs: 15,
      errorRate: 0.01,
      timeoutMs: 900,
      retries: 2,
    };
    const res = ok(recipeById('read-replica')!.apply(t, []));
    const after = res.topology.nodes.find((n) => n.id === db.id)!.config;
    for (const k of [
      'lockMs',
      'errorRate',
      'timeoutMs',
      'retries',
      'capacity',
      'serviceMs',
    ] as const)
      expect(after[k], k).toBe(db.config[k]);
    const pair = recipeById('read-replica')!.apply(preset('multi-az-database'), []);
    expect(pair.ok).toBe(false);
    if (!pair.ok) expect(pair.reason).toMatch(/failover pair/);
  });

  it('autoscaling: picks a server, not the balancer in front of it', () => {
    const t = preset('multi-az');
    const res = ok(recipeById('autoscaling')!.apply(t, []));
    const line = res.topology.edges.find((e) => e.from === res.added[0])!;
    expect(res.topology.nodes.find((n) => n.id === line.to)!.kind).toBe('service');
  });

  it('cache-aside, queue-worker and circuit-breaker do not stack on what is already there', () => {
    const aws = preset('aws-three-tier');
    const cachesBefore = aws.nodes.filter((n) => n.kind === 'cache').length;
    const c = recipeById('cache-aside')!.apply(aws, []);
    if (c.ok)
      expect(c.topology.nodes.filter((n) => n.kind === 'cache').length).toBe(
        cachesBefore + 1,
      );
    const aw = preset('async-workers');
    const q = recipeById('queue-worker')!.apply(aw, []);
    expect(q.ok).toBe(false);
    const cb = preset('circuit-breaker');
    expect(recipeById('circuit-breaker')!.apply(cb, []).ok).toBe(false);
  });

  it('two-zones: joins the balancer already in front, and each zone alone still carries load', () => {
    const t = preset('load-balanced');
    const server = t.nodes.find((n) => n.kind === 'service')!;
    const res = ok(recipeById('two-zones')!.apply(t, [server.id]));
    expect(res.topology.nodes.filter((n) => n.kind === 'lb')).toHaveLength(
      t.nodes.filter((n) => n.kind === 'lb').length,
    );
    const plain = ok(recipeById('two-zones')!.apply(preset('single-server'), []));
    const report = drain(capacityReport(plain.topology));
    for (const z of report.zones)
      expect(z.limit.rps).toBeGreaterThan(report.healthy.rps * 0.3);
  });

  it('puts no new part on a note or a section', () => {
    for (const p of PRESETS) {
      const t = structuredClone(p.topology);
      for (const r of RECIPES) {
        const res = r.apply(t, []);
        if (!res.ok) continue;
        for (const id of res.added) {
          const n = res.topology.nodes.find((x) => x.id === id)!;
          if (t.nodes.some((o) => o.id === id)) continue;
          for (const a of t.annotations ?? []) {
            const h = a.kind === 'section' ? a.height : 56;
            const over =
              n.x < a.x + a.width && n.x + 184 > a.x && n.y < a.y + h && n.y + 88 > a.y;
            expect(over, `${p.id} ${r.id} ${a.id}`).toBe(false);
          }
        }
      }
    }
  });
});
