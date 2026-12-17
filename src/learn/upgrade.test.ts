import { describe, expect, it } from 'vitest';
import { PRESETS } from '../sim/presets';
import type { Topology } from '../sim/types';
import { DEFAULT_SLO, findLimit } from './capacity';
import { limitAfter, perExtraThousand, raiseFleet, type RaiseResult } from './upgrade';

const topo = (id: string): Topology =>
  structuredClone(PRESETS.find((p) => p.id === id)!.topology);

function drain<T, R>(gen: Generator<T, R, void>): R {
  for (;;) {
    const step = gen.next();
    if (step.done) return step.value;
  }
}

describe('giving a part more copies of itself', () => {
  it('doubles the instances of a service and leaves the rest alone', () => {
    const t = topo('single-server');
    const svc = t.nodes.find((n) => n.kind === 'service')!;
    const r = raiseFleet(t, svc.id)!;
    expect(r.what).toBe('1 instance to 2');
    expect(r.design.nodes.find((n) => n.id === svc.id)!.config.instances).toBe(2);
    // the original is untouched, and no other part changed
    expect(svc.config.instances ?? 1).toBe(1);
    for (const n of r.design.nodes)
      if (n.id !== svc.id) expect(n).toEqual(t.nodes.find((o) => o.id === n.id));
  });

  it('adds one replica to a replica set, doubles shards, and has nothing for a queue', () => {
    const rr = topo('read-replicas');
    const rep = rr.nodes.find((n) => n.kind === 'replica')!;
    const before = rep.config.replicaCount ?? 1;
    expect(raiseFleet(rr, rep.id)!.what).toBe(
      `${before} ${before === 1 ? 'replica' : 'replicas'} to ${before + 1}`,
    );
    const sh = topo('sharded-database');
    const shard = sh.nodes.find((n) => n.kind === 'shard')!;
    expect(
      raiseFleet(sh, shard.id)!.design.nodes.find((n) => n.id === shard.id)!.config
        .shardCount,
    ).toBe((shard.config.shardCount ?? 1) * 2);
    const aw = topo('async-workers');
    const q = aw.nodes.find((n) => n.kind === 'queue')!;
    expect(raiseFleet(aw, q.id)).toBeNull();
    expect(raiseFleet(aw, 'nope')).toBeNull();
  });

  it('measures a higher limit for the part that gave out, and none for one that did not', () => {
    const t = topo('single-server');
    const before = drain(findLimit(t));
    const limitWith = (kind: 'db' | 'service') => {
      const node = t.nodes.find((n) => n.kind === kind)!;
      return drain(limitAfter(raiseFleet(t, node.id)!, DEFAULT_SLO));
    };
    expect(before.status).toBe('found');
    // the database is what runs out here; more servers in front of it change nothing
    expect(limitWith('db').rps).toBeGreaterThan(before.rps * 1.5);
    expect(limitWith('service').rps).toBeLessThan(before.rps * 1.05);
  });

  it('prices each extra thousand rps only when it bought some', () => {
    const lim = (rps: number) => ({
      status: 'found' as const,
      rps,
      probes: [],
      failedAt: null,
    });
    const r = (after: number, extra: number | null): RaiseResult => ({
      nodeId: 'a',
      label: 'A',
      what: '1 instance to 2',
      before: lim(100),
      after: lim(after),
      extraPerMonth: extra,
      next: null,
      nextNodeId: null,
    });
    expect(perExtraThousand(r(1100, 50))).toBeCloseTo(50, 6);
    expect(perExtraThousand(r(100, 50))).toBeNull();
    expect(perExtraThousand(r(90, 50))).toBeNull();
    expect(perExtraThousand(r(1100, null))).toBeNull();
  });
});
