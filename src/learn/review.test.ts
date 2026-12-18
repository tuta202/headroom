import { describe, expect, it } from 'vitest';
import { PRESETS, defaultConfig } from '../sim/presets';
import type { NodeConfig, NodeKind, SimEdge, SimNode, Topology } from '../sim/types';
import { reviewDesign, type Finding, type RuleId } from './review';

/**
 * The review reads wiring, so every case is a topology and the findings it
 * should and should not produce. The presets are the real ones the app ships,
 * which keeps the rules honest about designs people will actually open.
 */

const n = (id: string, kind: NodeKind, cfg: Partial<NodeConfig> = {}): SimNode => ({
  id,
  kind,
  label: id,
  x: 0,
  y: 0,
  config: { ...defaultConfig(kind), ...cfg },
});
const e = (from: string, to: string, control = false): SimEdge => ({
  id: `${from}->${to}`,
  from,
  to,
  weight: 1,
  ...(control ? { control: true } : {}),
});
const design = (nodes: SimNode[], edges: SimEdge[]): Topology => ({ nodes, edges });

const rules = (f: Finding[]): RuleId[] => f.map((x) => x.rule);
const preset = (id: string): Topology => {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`no preset ${id}`);
  return p.topology;
};
const of = (f: Finding[], rule: RuleId) => f.filter((x) => x.rule === rule);

describe('single points of failure', () => {
  it('names the only server and the only database in a plain chain', () => {
    const f = reviewDesign(
      design(
        [n('c', 'client'), n('api', 'service'), n('db', 'db')],
        [e('c', 'api'), e('api', 'db')],
      ),
    );
    expect(
      of(f, 'single-point-of-failure')
        .map((x) => x.nodeIds[0])
        .sort(),
    ).toEqual(['api', 'db']);
    expect(of(f, 'single-point-of-failure').every((x) => x.severity === 'high')).toBe(
      true,
    );
  });

  it('does not name servers a balancer can choose between, but does name what they share', () => {
    const f = reviewDesign(preset('load-balanced'));
    const spof = of(f, 'single-point-of-failure').map((x) => x.nodeIds[0]);
    expect(spof).toEqual(['db']);
  });

  it('is satisfied by a standby behind a failover switch', () => {
    const f = reviewDesign(preset('multi-az-database'));
    // The app server is still alone; the database is not.
    const spof = of(f, 'single-point-of-failure').map((x) => x.nodeIds[0]);
    expect(spof).toContain('app');
    expect(spof).not.toContain('db-a');
    expect(spof).not.toContain('db-b');
  });

  it('says medium, not high, for a fleet that is still one box on the canvas', () => {
    const f = reviewDesign(
      design(
        [n('c', 'client'), n('api', 'service', { instances: 3 })],
        [e('c', 'api')],
      ),
    );
    const one = of(f, 'single-point-of-failure')[0];
    expect(one?.severity).toBe('medium');
    expect(one?.detail).toContain('3 machines');
  });

  it('leaves regional managed services alone', () => {
    const f = reviewDesign(
      design(
        [n('c', 'client'), n('gw', 'apigateway'), n('fn', 'lambda'), n('t', 'shard')],
        [e('c', 'gw'), e('gw', 'fn'), e('fn', 't')],
      ),
    );
    expect(of(f, 'single-point-of-failure')).toEqual([]);
  });

  it('counts every downstream a server calls as needed', () => {
    const f = reviewDesign(
      design(
        [
          n('c', 'client'),
          n('api', 'service', { instances: 2 }),
          n('cache', 'cache', { instances: 2 }),
        ],
        [e('c', 'api'), e('api', 'cache')],
      ),
    );
    expect(
      of(f, 'single-point-of-failure')
        .map((x) => x.nodeIds[0])
        .sort(),
    ).toEqual(['api', 'cache']);
  });

  it('says nothing about a design with no client', () => {
    const f = reviewDesign(design([n('api', 'service')], []));
    expect(of(f, 'single-point-of-failure')).toEqual([]);
  });

  it('survives a loop', () => {
    const t = design(
      [n('c', 'client'), n('a', 'service'), n('b', 'service')],
      [e('c', 'a'), e('a', 'b'), e('b', 'a')],
    );
    expect(() => reviewDesign(t)).not.toThrow();
  });
});

describe('health checks', () => {
  it('flags a balancer in front of two targets with the check off', () => {
    const f = reviewDesign(preset('load-balanced'));
    expect(of(f, 'no-health-check').map((x) => x.nodeIds[0])).toEqual(['lb']);
  });

  it('is quiet about a balancer in front of one target', () => {
    const f = reviewDesign(
      design(
        [n('c', 'client'), n('lb', 'lb'), n('a', 'service')],
        [e('c', 'lb'), e('lb', 'a')],
      ),
    );
    expect(of(f, 'no-health-check')).toEqual([]);
  });

  it('notes a slow check as information with the number in it', () => {
    const f = reviewDesign(preset('multi-az'));
    expect(of(f, 'no-health-check')).toEqual([]);
    const slow = of(f, 'slow-health-check');
    expect(slow).toHaveLength(1);
    expect(slow[0]?.severity).toBe('info');
    expect(slow[0]?.title).toContain('20 seconds');
  });

  it('is quiet once the check is short', () => {
    const t = structuredClone(preset('multi-az'));
    const alb = t.nodes.find((x) => x.id === 'alb')!;
    alb.config = { ...alb.config, healthCheckMs: 5000 };
    const f = reviewDesign(t);
    expect(of(f, 'no-health-check')).toEqual([]);
    expect(of(f, 'slow-health-check')).toEqual([]);
  });
});

describe('a standby', () => {
  it('is high severity when smaller than the primary', () => {
    const t = structuredClone(preset('multi-az-database'));
    const b = t.nodes.find((x) => x.id === 'db-b')!;
    b.config = { ...b.config, capacity: 1 };
    const f = of(reviewDesign(t), 'standby-smaller');
    expect(f).toHaveLength(1);
    expect(f[0]?.severity).toBe('high');
    expect(f[0]?.nodeIds).toEqual(['db-b', 'db-a']);
  });

  it('is fine when equal, and the failover gap is information', () => {
    const f = reviewDesign(preset('multi-az-database'));
    expect(of(f, 'standby-smaller')).toEqual([]);
    expect(of(f, 'failover-gap')[0]?.title).toContain('30 seconds');
  });
});

describe('autoscaler', () => {
  it('flags a floor at or above its ceiling', () => {
    const t = structuredClone(preset('autoscaling-service'));
    const s = t.nodes.find((x) => x.kind === 'autoscaler')!;
    s.config = { ...s.config, minCapacity: 5, maxCapacity: 5 };
    expect(of(reviewDesign(t), 'autoscaler-no-room')).toHaveLength(1);
  });

  it('is quiet on the shipped example', () => {
    expect(
      of(reviewDesign(preset('autoscaling-service')), 'autoscaler-no-room'),
    ).toEqual([]);
  });
});

describe('queues and the rest', () => {
  it('asks for a dead-letter queue once, naming every queue', () => {
    const f = reviewDesign(
      design(
        [n('c', 'client'), n('q', 'queue'), n('q2', 'queue'), n('w', 'worker')],
        [e('c', 'q'), e('c', 'q2'), e('q', 'w'), e('q2', 'w')],
      ),
    );
    const dl = of(f, 'queue-without-dead-letter');
    expect(dl).toHaveLength(1);
    expect(dl[0]?.nodeIds).toEqual(['q', 'q2']);
  });

  it('is satisfied by a retry queue', () => {
    expect(
      of(reviewDesign(preset('resilient-delivery')), 'queue-without-dead-letter'),
    ).toEqual([]);
  });

  it('names a part wired to nothing', () => {
    const f = reviewDesign(
      design([n('c', 'client'), n('a', 'service'), n('lone', 'cache')], [e('c', 'a')]),
    );
    expect(of(f, 'disconnected').map((x) => x.nodeIds[0])).toEqual(['lone']);
  });

  it('does not call an autoscaler disconnected', () => {
    expect(of(reviewDesign(preset('autoscaling-service')), 'disconnected')).toEqual([]);
  });
});

describe('order and shape', () => {
  it('lists high before medium before information, with unique ids', () => {
    const f = reviewDesign(preset('load-balanced'));
    const rank = { high: 0, medium: 1, info: 2 } as const;
    for (let i = 1; i < f.length; i++) {
      expect(rank[f[i]!.severity]).toBeGreaterThanOrEqual(rank[f[i - 1]!.severity]);
    }
    expect(new Set(f.map((x) => x.id)).size).toBe(f.length);
  });

  it('gives every finding a title, a reason and something to try', () => {
    for (const p of PRESETS) {
      for (const x of reviewDesign(p.topology)) {
        expect(x.title.length, `${p.id} ${x.id}`).toBeGreaterThan(10);
        expect(x.detail.length, `${p.id} ${x.id}`).toBeGreaterThan(30);
        expect(x.fix.length, `${p.id} ${x.id}`).toBeGreaterThan(20);
        expect(x.nodeIds.length, `${p.id} ${x.id}`).toBeGreaterThan(0);
        expect(x.title + x.detail + x.fix, `${p.id} ${x.id} dash`).not.toContain('—');
      }
    }
  });

  it('names only parts the design has', () => {
    for (const p of PRESETS) {
      const ids = new Set(p.topology.nodes.map((x) => x.id));
      for (const x of reviewDesign(p.topology)) {
        for (const id of x.nodeIds)
          expect(ids.has(id), `${p.id} ${x.id} ${id}`).toBe(true);
      }
    }
  });

  it('has rules that fire on the shipped AWS references, and reads them as intended', () => {
    const f = reviewDesign(preset('aws-three-tier'));
    expect(rules(f)).toContain('slow-health-check');
    expect(rules(f)).toContain('failover-gap');
    // The database has a standby, so it is not reported alone.
    const spof = of(f, 'single-point-of-failure').map((x) => x.nodeIds[0]);
    expect(spof).not.toContain('db-a');
  });
});

describe('wiring that does nothing', () => {
  const base = [n('c', 'client'), n('s', 'service')];

  it('names an autoscaler joined to nothing, and points at the recipe', () => {
    const f = reviewDesign(design([...base, n('a', 'autoscaler')], [e('c', 's')]));
    const hit = of(f, 'autoscaler-no-target');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.nodeIds).toEqual(['a']);
    expect(hit[0]!.recipe).toBe('autoscaling');
  });

  it('is quiet once the autoscaler is joined to a server, flagged or not', () => {
    for (const control of [true, false]) {
      const f = reviewDesign(
        design([...base, n('a', 'autoscaler')], [e('c', 's'), e('a', 's', control)]),
      );
      expect(of(f, 'autoscaler-no-target')).toHaveLength(0);
      expect(of(f, 'autoscaler-unscalable-target')).toHaveLength(0);
    }
  });

  it('names an autoscaler pointed at a part that has no copies to add', () => {
    const f = reviewDesign(
      design(
        [...base, n('o', 'objectstore'), n('a', 'autoscaler')],
        [e('c', 's'), e('s', 'o'), e('a', 'o', true)],
      ),
    );
    const hit = of(f, 'autoscaler-unscalable-target');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.nodeIds).toEqual(['a', 'o']);
  });

  it('names a queue nothing reads, and not one a worker drains', () => {
    const lonely = reviewDesign(
      design([...base, n('q', 'queue')], [e('c', 's'), e('s', 'q')]),
    );
    expect(of(lonely, 'queue-no-consumer').map((x) => x.nodeIds[0])).toEqual(['q']);
    expect(of(lonely, 'queue-no-consumer')[0]!.recipe).toBe('queue-worker');
    const drained = reviewDesign(
      design(
        [...base, n('q', 'queue'), n('w', 'worker')],
        [e('c', 's'), e('s', 'q'), e('q', 'w')],
      ),
    );
    expect(of(drained, 'queue-no-consumer')).toHaveLength(0);
  });

  it('names a wire into something that takes no requests', () => {
    for (const kind of ['autoscaler', 'cron'] as const) {
      const f = reviewDesign(
        design([...base, n('x', kind)], [e('c', 's'), e('s', 'x')]),
      );
      const hit = of(f, 'wired-into-source');
      expect(hit, kind).toHaveLength(1);
      expect(hit[0]!.severity).toBe('high');
      expect(hit[0]!.nodeIds).toEqual(['s', 'x']);
    }
    // a wire out of them is the normal direction
    const ok = reviewDesign(
      design([...base, n('x', 'cron')], [e('c', 's'), e('x', 's')]),
    );
    expect(of(ok, 'wired-into-source')).toHaveLength(0);
  });

  it('says nothing about any shipped example', () => {
    const wiring: RuleId[] = [
      'autoscaler-no-target',
      'autoscaler-unscalable-target',
      'queue-no-consumer',
      'wired-into-source',
    ];
    for (const p of PRESETS)
      for (const x of reviewDesign(p.topology))
        expect(wiring.includes(x.rule), `${p.id} ${x.id}`).toBe(false);
  });
});
