import { describe, expect, it } from 'vitest';
import type { Section } from '../sim/annotations';
import { defaultConfig, PRESETS } from '../sim/presets';
import type { NodeConfig, SimNode, Topology } from '../sim/types';
import {
  FLAP_DOWN_MS,
  FLAP_EVERY_MS,
  capacityReport,
  flakyCandidates,
  isRegionSection,
  regionsOf,
  weakestZone,
  withFlappingLinks,
  zonesOf,
} from './capacity';

const node = (
  id: string,
  kind: SimNode['kind'],
  x: number,
  y: number,
  over: Partial<NodeConfig> = {},
): SimNode => ({
  id,
  kind,
  label: id,
  x,
  y,
  config: { ...defaultConfig(kind), ...over },
});

const section = (
  id: string,
  label: string,
  x: number,
  y: number,
  w: number,
  h: number,
): Section => ({
  id,
  kind: 'section',
  label,
  x,
  y,
  width: w,
  height: h,
  tone: 0,
});

function run(design: Topology, opts = { warmupS: 5, windowS: 10, rounds: 2 }) {
  const gen = capacityReport(design, undefined, opts);
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}

describe('regions and zones', () => {
  const outer = section('r', 'North', 0, 0, 1000, 400);
  const innerA = section('a', 'Zone a', 20, 20, 400, 360);
  const innerB = section('b', 'Zone b', 500, 20, 400, 360);
  const named = section('n', 'The EU region', 0, 600, 300, 200);
  const plain = section('p', 'Availability zone c', 0, 900, 300, 200);

  it('is a region when it holds other sections, or says so', () => {
    const all = [outer, innerA, innerB, named, plain];
    expect(isRegionSection(outer, all)).toBe(true);
    expect(isRegionSection(innerA, all)).toBe(false);
    expect(isRegionSection(named, all)).toBe(true);
    expect(isRegionSection(plain, all)).toBe(false);
    // a word that only contains it does not count
    expect(isRegionSection({ ...plain, label: 'Regional cache' }, [plain])).toBe(false);
  });

  it('keeps the zones out of the regions and the regions out of the zones', () => {
    const design: Topology = {
      nodes: [
        node('c', 'client', 5000, 0),
        node('s1', 'service', 40, 40),
        node('s2', 'service', 520, 40),
        node('s3', 'service', 20, 650),
        node('s4', 'service', 20, 950),
      ],
      edges: [],
      annotations: [outer, innerA, innerB, named, plain],
    };
    expect(regionsOf(design).map((r) => r.id)).toEqual(['r', 'n']);
    expect(zonesOf(design).map((z) => z.id)).toEqual(['a', 'b', 'p']);
    // a region holds everything in it, zones and all
    expect(regionsOf(design)[0]!.nodes.map((n) => n.id)).toEqual(['s1', 's2']);
  });

  it('shipped multi-region example has two regions and no zones', () => {
    const t = PRESETS.find((p) => p.id === 'multi-region')!.topology;
    expect(regionsOf(t)).toHaveLength(2);
    expect(zonesOf(t)).toHaveLength(0);
  });
});

describe('a link that comes and goes', () => {
  it('cuts and restores each link on a schedule, starting from a working one', () => {
    const t = withFlappingLinks(
      { nodes: [], edges: [] },
      ['e1', 'e2'],
      1000,
      10_000,
      31_000,
    );
    const f = t.faults!;
    // drops at 5 s, 15 s, 25 s, each for 1 s, on both links
    expect(
      f
        .filter((x) => x.action === 'cut' && 'edgeId' in x && x.edgeId === 'e1')
        .map((x) => x.atMs),
    ).toEqual([5000, 15_000, 25_000]);
    expect(
      f
        .filter((x) => x.action === 'restore' && 'edgeId' in x && x.edgeId === 'e2')
        .map((x) => x.atMs),
    ).toEqual([6000, 16_000, 26_000]);
    expect(f).toHaveLength(12);
  });

  it('offers the boundary nearest the clients first, and never one leaving a client', () => {
    const t: Topology = {
      nodes: [
        node('c', 'client', 0, 0),
        node('lb', 'lb', 0, 0),
        node('app', 'service', 0, 0),
        node('db', 'db', 0, 0),
      ],
      edges: [
        { id: 'e0', from: 'c', to: 'lb', weight: 1 },
        { id: 'e1', from: 'lb', to: 'app', weight: 1 },
        { id: 'e2', from: 'app', to: 'db', weight: 1 },
      ],
    };
    const c = flakyCandidates(t);
    expect(c.map((x) => x.edgeIds)).toEqual([['e1'], ['e2']]);
    expect(c[0]!.nodeIds.sort()).toEqual(['app', 'lb']);
  });

  it('shows what retries are worth: the same flaps, far fewer failures', () => {
    const design = (retries: number): Topology => ({
      nodes: [
        node('c', 'client', 0, 0, { rps: 40, timeoutMs: 3000 }),
        node('app', 'service', 0, 0, {
          capacity: 16,
          serviceMs: 20,
          retries,
          timeoutMs: 500,
        }),
        node('db', 'db', 0, 0, { capacity: 16, serviceMs: 10 }),
      ],
      edges: [
        { id: 'e0', from: 'c', to: 'app', weight: 1 },
        { id: 'e1', from: 'app', to: 'db', weight: 1 },
      ],
    });
    const without = run(design(0)).flaky!.find((f) => f.edgeIds.includes('e1'))!;
    const withRetries = run(design(3)).flaky!.find((f) => f.edgeIds.includes('e1'))!;
    // about a tenth of the time the link is down, and nothing retries
    expect(without.errorPct!).toBeGreaterThan(5);
    expect(without.passed).toBe(false);
    expect(without.steady!.errorPct).toBe(0);
    // retries wait out most of a one second drop only if there are enough of them: fewer fail
    expect(withRetries.errorPct!).toBeLessThan(without.errorPct!);
  });
});

describe('the report', () => {
  it('lists the regions of a design and counts them in the weakest loss', () => {
    const t = PRESETS.find((p) => p.id === 'multi-region')!.topology;
    const r = run(t);
    expect(r.regions).toHaveLength(2);
    expect(r.zones).toHaveLength(0);
    const weakest = weakestZone(r);
    expect(weakest).not.toBeNull();
    expect([
      'United States region, taking traffic',
      'Europe region, idle until it is needed',
    ]).toContain(weakest!.label);
    // the standby region takes over after the switch notices
    expect(r.regions![0]!.noticeMs).toBe(5000);
  });

  it('has no region or flaky cases for a design with nothing to lose', () => {
    const r = run({
      nodes: [node('c', 'client', 0, 0, { rps: 10 }), node('s', 'service', 0, 0)],
      edges: [{ id: 'e', from: 'c', to: 's', weight: 1 }],
    });
    expect(r.regions).toEqual([]);
    expect(r.flaky).toEqual([]);
  });

  it('keeps the flap schedule short of the engine cap', () => {
    expect(FLAP_DOWN_MS).toBeLessThan(FLAP_EVERY_MS);
  });
});
