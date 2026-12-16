import { describe, expect, it } from 'vitest';
import { PRESETS } from '../sim/presets';
import type { Topology } from '../sim/types';
import { capacityReport, findLimit, type CapacityReport } from './capacity';
import { explain } from './capacityExplain';

const topo = (id: string): Topology =>
  structuredClone(PRESETS.find((p) => p.id === id)!.topology);

function drain<R>(gen: Generator<unknown, R, void>): R {
  for (;;) {
    const s = gen.next();
    if (s.done) return s.value;
  }
}

describe('naming what held a design back', () => {
  it('names the part that filled up, and can say which to show', () => {
    const t = topo('single-server');
    const e = explain(t, drain(findLimit(t)));
    expect(e?.nodeId).toBe('db');
    expect(e?.text.length).toBeGreaterThan(0);
  });

  it('says nothing when nothing missed', () => {
    const t = topo('single-server');
    const l = drain(findLimit(t, { p99Ms: 60_000, errorPct: 100 }, { ceilingRps: 80 }));
    expect(l.status).toBe('beyond');
    expect(explain(t, l)).toBeNull();
  });

  it('never blames the crash it caused to take a zone down', () => {
    const t = topo('multi-az');
    const r: CapacityReport = drain(capacityReport(t));
    for (const z of r.zones) {
      const e = explain(t, z.limit);
      expect(e).not.toBeNull();
      expect(e!.text).not.toMatch(/you crashed|crashed it/);
    }
  });

  it('does not say nothing is struggling when the objective was missed', () => {
    const t = topo('multi-az');
    const r = drain(capacityReport(t));
    const e = explain(t, r.healthy);
    expect(e).not.toBeNull();
    expect(e!.text).not.toMatch(/Nothing is struggling/);
  });
});
