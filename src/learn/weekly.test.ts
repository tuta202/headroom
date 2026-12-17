import { describe, expect, it } from 'vitest';
import type { CapacityReport, Limit } from './capacity';
import { resultLine, scoreWeekly, weekId, weeklyFor, type WeeklySpec } from './weekly';
import type { Summary } from './capacityCost';

const limit = (rps: number, status: Limit['status'] = 'found'): Limit => ({
  status,
  rps,
  probes: [],
  failedAt: null,
});

const report = (over: Partial<CapacityReport> = {}): CapacityReport => ({
  offeredRps: 100,
  slo: { p99Ms: 300, errorPct: 1 },
  healthy: limit(1000),
  zones: [],
  servedAtOffered: {},
  ...over,
});

const spec: WeeklySpec = {
  id: '2026-W51',
  title: 't',
  story: 's',
  loadRps: 800,
  requireZone: true,
  requireSlow: true,
  payloadKb: 5,
  maxPerThousandRps: 400,
};

const zoneCase = (rps: number) => ({
  id: 'z',
  label: 'zone a',
  nodeIds: [],
  limit: limit(rps),
  noticeMs: 0,
});
const slowCase = (rps: number) => ({
  kind: 'db' as const,
  label: 'db',
  nodeIds: [],
  factor: 3,
  limit: limit(rps),
});
const summary = (per: number | null): Summary => ({
  name: '',
  perMonth: 0,
  offeredRps: 100,
  limitRps: 1000,
  zoneLimitRps: null,
  zoneLabel: null,
  perThousandRps: per,
  perThousandRpsSurviving: null,
});

describe('which week it is', () => {
  it('follows ISO 8601, in UTC', () => {
    expect(weekId(new Date('2026-12-17T10:00:00Z'))).toBe('2026-W51');
    expect(weekId(new Date('2026-01-01T00:00:00Z'))).toBe('2026-W01');
    // 31 Dec 2024 is a Tuesday in the first week of 2025.
    expect(weekId(new Date('2024-12-31T12:00:00Z'))).toBe('2025-W01');
    // 1 Jan 2021 is a Friday, still in the last week of 2020.
    expect(weekId(new Date('2021-01-01T12:00:00Z'))).toBe('2020-W53');
  });
});

describe('the brief of a week', () => {
  it('is the same for the same week, everywhere', () => {
    expect(weeklyFor('2026-W51')).toEqual(weeklyFor('2026-W51'));
  });

  it('draws many combinations of load and budget over a few years, not a handful', () => {
    const seen = new Set<string>();
    for (let y = 2026; y < 2030; y++) {
      for (let w = 1; w <= 52; w++) {
        const s = weeklyFor(`${y}-W${String(w).padStart(2, '0')}`);
        seen.add(`${s.loadRps}/${s.maxPerThousandRps}/${s.requireSlow}`);
      }
    }
    // 5 loads x 4 budgets x 2 = 40 combinations, 208 weeks drawn
    expect(seen.size).toBeGreaterThanOrEqual(30);
  });

  it('varies from week to week and stays inside what can be met', () => {
    const specs = Array.from({ length: 52 }, (_, i) =>
      weeklyFor(`2026-W${String(i + 1).padStart(2, '0')}`),
    );
    expect(new Set(specs.map((s) => s.loadRps)).size).toBeGreaterThan(2);
    expect(new Set(specs.map((s) => s.title)).size).toBeGreaterThan(2);
    for (const s of specs) {
      expect(s.loadRps).toBeGreaterThan(0);
      expect(s.maxPerThousandRps).toBeGreaterThan(0);
    }
  });
});

describe('scoring a design', () => {
  it('gives all of it to a design that meets every rung', () => {
    const s = scoreWeekly(
      spec,
      report({ zones: [zoneCase(900)], slow: [slowCase(850)] }),
      summary(300),
    );
    expect(s.points).toBe(100);
    expect(s.grade).toBe('Gold');
  });

  it('gives part of the points for part of the way, and never more than the whole', () => {
    const s = scoreWeekly(
      spec,
      report({ healthy: limit(400), zones: [zoneCase(200)], slow: [slowCase(400)] }),
      summary(300),
    );
    const by = Object.fromEntries(s.lines.map((l) => [l.key, l.earned]));
    expect(by).toEqual({ load: 20, zone: 7, slow: 7, budget: 0 });
    expect(s.grade).toBe('Not yet');
    const over = scoreWeekly(spec, report({ healthy: limit(99_999) }), null);
    expect(over.lines.find((l) => l.key === 'load')!.earned).toBe(40);
  });

  it('uses the worst zone and the worst slow case', () => {
    const s = scoreWeekly(
      spec,
      report({
        zones: [zoneCase(900), zoneCase(400)],
        slow: [slowCase(900), slowCase(200)],
      }),
      summary(300),
    );
    expect(s.lines.find((l) => l.key === 'zone')!.earned).toBe(15);
    expect(s.lines.find((l) => l.key === 'slow')!.earned).toBe(3);
  });

  it('says what is missing rather than scoring nothing in silence', () => {
    const s = scoreWeekly(spec, report(), null);
    const text = Object.fromEntries(s.lines.map((l) => [l.key, l.detail]));
    expect(text.zone).toMatch(/No zones/);
    expect(text.budget).toMatch(/Pick a cloud/);
    // a cloud chosen but nothing priced is not the same as no cloud chosen
    const priced = scoreWeekly(spec, report(), summary(null));
    expect(priced.lines.find((l) => l.key === 'budget')!.detail).toMatch(
      /could not be worked out/,
    );
  });

  it('leaves out, and does not fail, a rung the design has nothing to be held to on', () => {
    const s = scoreWeekly(spec, report({ zones: [zoneCase(900)] }), summary(300));
    expect(s.lines.map((l) => l.key)).toEqual(['load', 'zone', 'budget']);
    expect(s.skipped).toHaveLength(1);
    expect(s.max).toBe(85);
    expect(s.points).toBe(85);
    expect(s.grade).toBe('Gold');
  });

  it('counts the budget only for a design that carries the load', () => {
    const s = scoreWeekly(spec, report({ healthy: limit(100) }), summary(1));
    const b = s.lines.find((l) => l.key === 'budget')!;
    expect(b.earned).toBe(0);
    expect(b.detail).toMatch(/once the design carries the load/);
  });

  it('scores a design that takes no load at all as nothing', () => {
    const s = scoreWeekly(spec, report({ healthy: limit(0, 'none') }), summary(1));
    expect(s.lines.find((l) => l.key === 'load')!.earned).toBe(0);
  });

  it('leaves out a rung the brief does not ask for', () => {
    const s = scoreWeekly(
      { ...spec, requireSlow: false, requireZone: false },
      report(),
      summary(1),
    );
    expect(s.lines.map((l) => l.key)).toEqual(['load', 'budget']);
    expect(s.max).toBe(55);
  });

  it('writes a line that can be pasted', () => {
    const s = scoreWeekly(
      spec,
      report({ zones: [zoneCase(900)], slow: [slowCase(850)] }),
      summary(300),
    );
    expect(resultLine(spec, s)).toBe(
      'Headroom 2026-W51 "t" (800 rps): 100/100 Gold - load ok, zone ok, slow ok, budget ok',
    );
  });
});
