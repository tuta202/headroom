import { describe, expect, it } from 'vitest';
import { AWS } from './aws';
import { AZURE } from './azure';
import { GCP } from './gcp';
import { DEFAULT_ASSUMPTIONS } from './assumptions';
import {
  SECONDS_PER_MONTH,
  costDesign,
  internetFacing,
  tieredCost,
  usageOf,
} from './cost';
import { sizesFor } from './lookup';
import { defaultConfig } from '../../sim/presets';
import type { NodeKind, SimNode } from '../../sim/types';

/**
 * The bill lines that are neither an hourly size nor a flat per-request rate:
 * what each meter counts, and that a figure resting on an assumption says so.
 * Each expected number is worked out by hand from the published rate.
 */

const node = (kind: NodeKind, over: Partial<SimNode['config']> = {}): SimNode => ({
  id: 'n',
  kind,
  label: kind,
  x: 0,
  y: 0,
  config: { ...defaultConfig(kind), ...over },
});

const none = () => null;
const total = (kind: NodeKind, over = {}, rps = 0, busy = 0, assume = {}) =>
  costDesign(
    [node(kind, over)],
    AWS,
    none,
    { n: rps },
    {
      busy: { n: busy },
      assume: { ...DEFAULT_ASSUMPTIONS, ...assume },
    },
  );

describe('time spent working', () => {
  it('multiplies running seconds by the memory and the rate', () => {
    const lambda = node('lambda');
    const size = sizesFor('lambda', AWS).find((s) => s.name === '1024 MB')!;
    const cost = costDesign([lambda], AWS, () => size, { n: 0 }, { busy: { n: 10 } });
    const duration = cost.meters.find((m) => m.charge === 'Duration')!;
    // 10 GB-seconds a second at $0.0000166667 over a month.
    expect(duration.perMonth).toBeCloseTo(10 * 0.0000166667 * SECONDS_PER_MONTH, 2);
    expect(duration.assumed).toBe(false);
  });

  it('prices an unsized function at the vendor starting size, not at nothing', () => {
    const cost = total('lambda', {}, 0, 10);
    const duration = cost.meters.find((m) => m.charge === 'Duration')!;
    expect(duration.perMonth).toBeCloseTo(
      10 * 0.125 * 0.0000166667 * SECONDS_PER_MONTH,
      2,
    );
    expect(cost.unpriced).toEqual([]);
  });

  it('costs nothing for running time while the function sits idle', () => {
    const cost = total('lambda', {}, 0, 0);
    expect(cost.meters.find((m) => m.charge === 'Duration')?.perMonth).toBe(0);
  });

  it('bills a container by vCPU-seconds and GiB-seconds together, for the time it is busy', () => {
    const size = sizesFor('lambda', GCP).find((s) => s.name === '2 vCPU, 2 GiB')!;
    const cost = costDesign(
      [node('lambda')],
      GCP,
      () => size,
      { n: 0 },
      { busy: { n: 3 } },
    );
    const run = cost.meters.find((m) => m.charge.startsWith('CPU and memory'))!;
    // Three requests at once on one instance: it is billed while any runs, which
    // is all but e^-3 of the time.
    const billed = 1 - Math.exp(-3);
    expect(run.perMonth).toBeCloseTo(
      (billed * 2 * 0.000024 + billed * 2 * 0.0000025) * SECONDS_PER_MONTH,
      2,
    );
  });

  it('bills a shared instance for the time any request runs, not for each', () => {
    const size = sizesFor('lambda', GCP).find((s) => s.name === '1 vCPU, 512 MiB')!;
    const unit = (0.000024 + 0.5 * 0.0000025) * SECONDS_PER_MONTH;
    const at = (busy: number) =>
      costDesign(
        [node('lambda')],
        GCP,
        () => size,
        { n: 0 },
        { busy: { n: busy } },
      ).meters.find((m) => m.charge.startsWith('CPU and memory'))!.perMonth;
    // Barely loaded: requests rarely overlap, so it is close to their own time.
    expect(at(0.05) / (0.05 * unit)).toBeGreaterThan(0.97);
    // 200 at once needs 3 instances, which are busy nearly all the time: 3, not 200.
    expect(at(200) / unit).toBeCloseTo(3, 1);
  });

  it('bills a Lambda for each invocation, which has an instance to itself', () => {
    const size = sizesFor('lambda', AWS).find((s) => s.name === '1024 MB')!;
    const cost = costDesign(
      [node('lambda')],
      AWS,
      () => size,
      { n: 0 },
      { busy: { n: 200 } },
    );
    expect(cost.meters.find((m) => m.charge === 'Duration')!.perMonth).toBeCloseTo(
      200 * 0.0000166667 * SECONDS_PER_MONTH,
      1,
    );
  });

  it('shares Azure Functions instances the same way, 100 requests to an instance', () => {
    const size = sizesFor('lambda', AZURE).find((s) => s.name === '1024 MB')!;
    const cost = costDesign(
      [node('lambda')],
      AZURE,
      () => size,
      { n: 0 },
      { busy: { n: 250 } },
    );
    // 3 instances, busy nearly all the time, at 1 GiB each.
    expect(
      cost.meters.find((m) => m.charge === 'Execution time')!.perMonth /
        (0.000016 * SECONDS_PER_MONTH),
    ).toBeCloseTo(3, 1);
  });

  it("is derived from completions and service time, or a function's own readout", () => {
    const svc = node('service', { serviceMs: 200 });
    const lam = node('lambda');
    svc.id = 'a';
    lam.id = 'b';
    lam.config.maxConcurrency = 100;
    const { rates, busy } = usageOf([svc, lam], {
      a: { throughput: 50 },
      b: { throughput: 50, runningNow: 90, utilization: 0.12 },
    });
    expect(rates).toEqual({ a: 50, b: 50 });
    expect(busy.a).toBeCloseTo(10, 5);
    // The smoothed concurrency, 12 of 100, not the instant 90.
    expect(busy.b).toBe(12);
  });
});

describe('fixed and by-the-unit lines', () => {
  it('charges a load balancer by the hour even with no traffic', () => {
    const cost = total('lb', {}, 0);
    expect(
      cost.meters.find((m) => m.charge === 'Load balancer hours')?.perMonth,
    ).toBeCloseTo(0.0225 * 730, 3);
    expect(cost.unpriced).toEqual([]);
  });

  it('counts capacity units from the larger of requests and data', () => {
    const cost = total('lb', {}, 1000, 0, { payloadKb: 50 });
    const units = cost.meters.find((m) => m.charge === 'Capacity units')!;
    // 1000 req/s is 40 units by requests; 50 KB each is 171.66 GB an hour.
    const gbPerHour = (1000 * 50 * 3600) / 1_048_576;
    expect(units.perMonth).toBeCloseTo(gbPerHour * 0.008 * 730, 2);
    expect(units.assumed).toBe(true);
  });

  it('charges by the shard hour, one per partition', () => {
    const cost = total('streambroker', { partitions: 4 }, 0);
    expect(cost.meters.find((m) => m.charge === 'Shard hours')?.perMonth).toBeCloseTo(
      4 * 0.015 * 730,
      3,
    );
  });

  it('counts throughput units at one for each thousand events a second, at least one', () => {
    const hubs = (rps: number) =>
      costDesign([node('streambroker')], AZURE, none, { n: rps }).meters.find(
        (m) => m.charge === 'Throughput units',
      )!.perMonth;
    expect(hubs(0)).toBeCloseTo(0.03 * 730, 3);
    expect(hubs(2500)).toBeCloseTo(3 * 0.03 * 730, 3);
  });

  it('adds a flat monthly fee as it stands', () => {
    const cost = total('ratelimiter', {}, 0);
    expect(
      cost.meters.filter((m) => m.detail === 'a month').map((m) => m.perMonth),
    ).toEqual(expect.arrayContaining([5, 1]));
  });
});

describe('units a request is more than one of', () => {
  it('rounds a payload up to whole units and splits reads from writes', () => {
    // 50 KB: 13 read units of 4 KB, 50 write units of 1 KB; 80% reads.
    const cost = total('shard', {}, 100, 0, { payloadKb: 50, readShare: 0.8 });
    const read = cost.meters.find((m) => m.charge === 'Read request units')!;
    const write = cost.meters.find((m) => m.charge === 'Write request units')!;
    expect(read.perMonth).toBeCloseTo(80 * 13 * 0.125 * (SECONDS_PER_MONTH / 1e6), 2);
    expect(write.perMonth).toBeCloseTo(20 * 50 * 0.625 * (SECONDS_PER_MONTH / 1e6), 2);
    expect(read.assumed && write.assumed).toBe(true);
  });

  it('does not list a table as left out any more', () => {
    const cost = total('shard', {}, 100);
    expect(cost.notCounted).toEqual([]);
    expect(cost.unpriced).toEqual([]);
  });
});

describe('data moved and kept', () => {
  it('prices what is served from the assumed payload', () => {
    const cost = total('cdn', {}, 100, 0, { payloadKb: 50 });
    const out = cost.meters.find((m) => m.charge === 'Data transfer out')!;
    const gb = (100 * 50 * SECONDS_PER_MONTH) / 1_048_576;
    // 12,500 GB is past the first 10 TB, so the last of it is at the second step
    expect(out.perMonth).toBeCloseTo(
      tieredCost(
        gb,
        AWS.kinds.cdn!.charges!.flatMap((c) =>
          c.meter === 'perGb' && c.tiers ? [...c.tiers] : [],
        ),
      ),
      2,
    );
    expect(out.perMonth).toBeLessThan(gb * 0.085);
    expect(out.assumed).toBe(true);
  });

  it('prices what is held from the assumed size, whatever the load', () => {
    const idle = total('objectstore', {}, 0, 0, { storedGb: 200 });
    const busy = total('objectstore', {}, 500, 0, { storedGb: 200 });
    const stored = (c: typeof idle) =>
      c.meters.find((m) => m.charge === 'Storage')!.perMonth;
    expect(stored(idle)).toBeCloseTo(200 * 0.023, 6);
    expect(stored(busy)).toBe(stored(idle));
  });

  it('rises with the payload and with nothing else changed', () => {
    const small = total('cdn', {}, 100, 0, { payloadKb: 10 });
    const large = total('cdn', {}, 100, 0, { payloadKb: 500 });
    expect(large.perMonth).toBeGreaterThan(small.perMonth);
  });
});

describe('the total', () => {
  it('includes every line, and an unpriced kind stays unpriced', () => {
    const cost = total('shard', {}, 100);
    expect(cost.perMonth).toBeCloseTo(
      cost.meters.reduce((a, m) => a + m.perMonth, 0),
      6,
    );
    const none2 = costDesign([node('graphdb')], AWS, none);
    expect(none2.unpriced).toEqual(['graphdb']);
  });

  it('prices nothing without a vendor', () => {
    const cost = costDesign([node('cdn')], null, none, { n: 100 });
    expect(cost.meters).toEqual([]);
    expect(cost.perMonth).toBe(0);
  });
});

describe('figures for one part', () => {
  it('replace the shared ones for that part only', () => {
    const a = { ...node('cdn'), id: 'a' };
    const b = { ...node('cdn'), id: 'b' };
    const cost = costDesign(
      [a, b],
      AWS,
      none,
      { a: 100, b: 100 },
      {
        assume: { ...DEFAULT_ASSUMPTIONS, payloadKb: 10 },
        nodeAssume: { b: { payloadKb: 500 } },
      },
    );
    const out = (id: string) =>
      cost.meters.find((m) => m.nodeId === id && m.charge === 'Data transfer out')!
        .perMonth;
    expect(out('b') / out('a')).toBeCloseTo(50, 6);
  });

  it('use the shared figure for what a part does not set', () => {
    const a = { ...node('objectstore'), id: 'a' };
    const cost = costDesign(
      [a],
      AWS,
      none,
      { a: 0 },
      {
        assume: { ...DEFAULT_ASSUMPTIONS, storedGb: 100 },
        nodeAssume: { a: { payloadKb: 1 } },
      },
    );
    expect(cost.meters.find((m) => m.charge === 'Storage')!.perMonth).toBeCloseTo(
      100 * 0.023,
      6,
    );
  });
});

describe('internet transfer', () => {
  const edge = (kind: NodeKind, id: string): SimNode => ({ ...node(kind), id });

  it('finds the parts a client connects to, and no others', () => {
    const nodes = [edge('client', 'c'), edge('lb', 'lb'), edge('service', 'app')];
    const found = internetFacing(nodes, [
      { from: 'c', to: 'lb' },
      { from: 'lb', to: 'app' },
    ]);
    expect([...found]).toEqual(['lb']);
    expect(internetFacing(nodes, undefined).size).toBe(0);
  });

  it('bills the data a client-facing part sends, at the assumed request size', () => {
    const lb = edge('lb', 'lb');
    const app = edge('service', 'app');
    const cost = costDesign(
      [lb, app],
      AWS,
      none,
      { lb: 10, app: 10 },
      {
        assume: { ...DEFAULT_ASSUMPTIONS, payloadKb: 100 },
        internet: new Set(['lb']),
      },
    );
    const out = cost.meters.filter(
      (m) => m.charge === 'Data transfer out to the internet',
    );
    expect(out.map((m) => m.nodeId)).toEqual(['lb']);
    // about 2.5 TB a month: inside the first step, so the headline rate
    const gb = (10 * 100 * SECONDS_PER_MONTH) / 1_048_576;
    expect(out[0]!.perMonth).toBeCloseTo(gb * 0.09, 2);
    expect(out[0]!.assumed).toBe(true);
  });

  it('bills nothing for it when no part is known to face a client', () => {
    const cost = costDesign([edge('lb', 'lb')], AWS, none, { lb: 100 });
    expect(cost.meters.some((m) => m.charge.includes('internet'))).toBe(false);
  });

  it('does not charge twice where the part has its own transfer price', () => {
    const cdn = edge('cdn', 'cdn');
    const cost = costDesign(
      [cdn],
      AWS,
      none,
      { cdn: 100 },
      { internet: new Set(['cdn']) },
    );
    expect(cost.meters.filter((m) => m.charge.includes('transfer'))).toHaveLength(1);
  });

  it('prices each cloud at its own first paid rate, inside its first step', () => {
    const rate = (v: typeof AWS, kind: NodeKind) => {
      // 5,000 GB in the month: past every free step, inside the first paid one.
      const m = costDesign(
        [edge(kind, 'n')],
        v,
        none,
        { n: 1 },
        {
          assume: {
            ...DEFAULT_ASSUMPTIONS,
            payloadKb: (5000 * 1_048_576) / SECONDS_PER_MONTH,
          },
          internet: new Set(['n']),
        },
      ).meters.find((x) => x.charge.toLowerCase().includes('internet'))!;
      return m.perMonth;
    };
    expect(rate(AWS, 'lb')).toBeCloseTo(5000 * 0.09, 2);
    expect(rate(GCP, 'lb')).toBeCloseTo(0.12 * 1023 + 0.11 * 3976, 2);
    expect(rate(AZURE, 'lb')).toBeCloseTo(0.087 * 4900, 2);
  });
});

describe('prices that fall with volume', () => {
  const tiers = [
    { upToGb: 100, perGb: 0 },
    { upToGb: 1_000, perGb: 0.1 },
    { perGb: 0.05 },
  ];

  it('bills each step only for the part of the volume inside it', () => {
    expect(tieredCost(0, tiers)).toBe(0);
    expect(tieredCost(Number.NaN, tiers)).toBe(0);
    expect(tieredCost(-5, tiers)).toBe(0);
    expect(tieredCost(50, tiers)).toBe(0);
    expect(tieredCost(1_000, tiers)).toBeCloseTo(90, 6);
    expect(tieredCost(3_000, tiers)).toBeCloseTo(90 + 2_000 * 0.05, 6);
  });

  it('is cheaper per GB at high volume than the first step alone says', () => {
    const edge = (id: string): SimNode => ({ ...node('lb'), id });
    const bill = (rps: number) =>
      costDesign(
        [edge('lb')],
        AWS,
        none,
        { lb: rps },
        {
          assume: { ...DEFAULT_ASSUMPTIONS, payloadKb: 100 },
          internet: new Set(['lb']),
        },
      ).meters.find((m) => m.charge.includes('internet'))!.perMonth;
    // Ten times the traffic costs less than ten times the money.
    expect(bill(1_000)).toBeLessThan(bill(100) * 10);
    expect(bill(1_000)).toBeCloseTo(
      tieredCost(
        (1_000 * 100 * SECONDS_PER_MONTH) / 1_048_576,
        AWS.kinds.lb!.egress!.tiers!,
      ),
      2,
    );
  });

  it('counts every part that serves the data in one total, and splits the bill by share', () => {
    const lb = { ...node('lb'), id: 'lb' };
    const api = { ...node('apigateway'), id: 'api' };
    const bill = costDesign(
      [lb, api],
      AWS,
      none,
      { lb: 300, api: 100 },
      {
        assume: { ...DEFAULT_ASSUMPTIONS, payloadKb: 100 },
        internet: new Set(['lb', 'api']),
      },
    );
    const out = bill.meters.filter((m) => m.charge.includes('internet'));
    expect(out).toHaveLength(2);
    const gb = (400 * 100 * SECONDS_PER_MONTH) / 1_048_576;
    const all = tieredCost(gb, AWS.kinds.lb!.egress!.tiers!);
    expect(out[0]!.perMonth + out[1]!.perMonth).toBeCloseTo(all, 2);
    const mine = (id: string) => out.find((m) => m.nodeId === id)!.perMonth;
    expect(mine('lb') / mine('api')).toBeCloseTo(3, 6);
  });

  it('carries the published tables for the three clouds', () => {
    const rates = (v: typeof AWS) =>
      v.kinds.lb!.egress!.tiers!.map((t) => [t.upToGb, t.perGb]);
    expect(rates(AWS)).toEqual([
      [10_240, 0.09],
      [51_200, 0.085],
      [153_600, 0.07],
      [undefined, 0.05],
    ]);
    expect(rates(GCP)).toEqual([
      [1, 0],
      [1_024, 0.12],
      [10_240, 0.11],
      [undefined, 0.08],
    ]);
    expect(rates(AZURE)).toEqual([
      [100, 0],
      [10_335, 0.087],
      [51_295, 0.083],
      [153_695, 0.07],
      [undefined, 0.05],
    ]);
  });
});

describe('media and search, the products left unpriced', () => {
  it('bills a transcoder by the minute of media, for the job length assumed', () => {
    const t = { ...node('transcoder'), id: 't' };
    const cost = costDesign(
      [t],
      AWS,
      none,
      { t: 2 },
      {
        assume: { ...DEFAULT_ASSUMPTIONS, jobMinutes: 10 },
      },
    );
    // 2 jobs a second of 10 minutes each: 20 minutes a second.
    expect(cost.meters[0]!.perMonth).toBeCloseTo(20 * 0.015 * SECONDS_PER_MONTH, 1);
    expect(cost.meters[0]!.assumed).toBe(true);
    const gcp = costDesign(
      [t],
      GCP,
      none,
      { t: 2 },
      { assume: { ...DEFAULT_ASSUMPTIONS, jobMinutes: 10 } },
    );
    expect(gcp.meters[0]!.perMonth).toBeCloseTo(20 * 0.03 * SECONDS_PER_MONTH, 1);
  });

  it('prices a search cluster by the hour at the default size, by the fleet', () => {
    const s = { ...node('searchindex', { instances: 3 }), id: 's' };
    const cost = costDesign([s], AWS, none, {});
    expect(cost.nodes[0]).toMatchObject({ sizeName: 'r6g.large.search', fleet: 3 });
    expect(cost.perMonth).toBeCloseTo(3 * 0.167 * 730, 2);
    expect(cost.unpriced).toEqual([]);
  });

  it('prices Cosmos DB reads by the 10 KB and a write as a floor', () => {
    const t = { ...node('shard'), id: 't' };
    const at = (payloadKb: number) =>
      costDesign(
        [t],
        AZURE,
        none,
        { t: 100 },
        {
          assume: { ...DEFAULT_ASSUMPTIONS, payloadKb, readShare: 1 },
        },
      ).meters.find((m) => m.charge === 'Read request units')!.perMonth;
    const perUnit = 100 * 0.25 * (SECONDS_PER_MONTH / 1e6);
    expect(at(1)).toBeCloseTo(perUnit * 1, 4);
    expect(at(100)).toBeCloseTo(perUnit * 10, 4);
  });

  it('prices Front Door and Cloud Storage and CDN', () => {
    const cdn = costDesign([{ ...node('cdn'), id: 'c' }], AZURE, none, { c: 0 });
    expect(cdn.meters.find((m) => m.charge === 'Base fee')!.perMonth).toBe(35);
    const bucket = costDesign(
      [{ ...node('objectstore'), id: 'b' }],
      GCP,
      none,
      { b: 0 },
      {
        assume: { ...DEFAULT_ASSUMPTIONS, storedGb: 500 },
      },
    );
    expect(bucket.meters.find((m) => m.charge === 'Storage')!.perMonth).toBeCloseTo(
      10,
      6,
    );
    const gcpCdn = costDesign([{ ...node('cdn'), id: 'c' }], GCP, none, { c: 100 });
    expect(gcpCdn.meters.map((m) => m.charge)).toEqual(
      expect.arrayContaining(['Cache data transfer out', 'Cache lookup requests']),
    );
  });
});
