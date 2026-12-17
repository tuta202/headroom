import { describe, expect, it } from 'vitest';
import { AWS } from './aws';
import { AZURE } from './azure';
import { GCP } from './gcp';
import { DEFAULT_ASSUMPTIONS } from './assumptions';
import { SECONDS_PER_MONTH, costDesign, tieredMillions } from './cost';
import { defaultConfig } from '../../sim/presets';
import type { NodeKind, SimNode } from '../../sim/types';
import type { Charge, MillionTier, Vendor } from './types';

/**
 * Prices that fall with the month's volume, other than internet transfer
 * (costMeters.test.ts): requests, storage and a CDN's own transfer. Each table
 * here is written out from the price list it came from (see the notes in each
 * vendor file for where), so a change to a table has to be a change to this
 * file too.
 */

const node = (kind: NodeKind, id = 'n'): SimNode => ({
  id,
  kind,
  label: id,
  x: 0,
  y: 0,
  config: defaultConfig(kind),
});

const none = () => null;

/** What every line that has steps on this kind carries, by the line's name. */
function stepsOf(v: Vendor, kind: NodeKind) {
  const m = v.kinds[kind];
  const out: Record<string, readonly unknown[]> = {};
  for (const c of m?.charges ?? []) {
    if ((c.meter === 'perGb' || c.meter === 'perMillion') && c.tiers)
      out[c.label] = c.tiers;
  }
  if (m?.requests?.tiers) out.requests = m.requests.tiers;
  return out;
}

describe('the published step tables', () => {
  it('AWS', () => {
    expect(stepsOf(AWS, 'cdn')['Data transfer out']).toEqual([
      { upToGb: 10_240, perGb: 0.085 },
      { upToGb: 51_200, perGb: 0.08 },
      { upToGb: 153_600, perGb: 0.06 },
      { upToGb: 512_000, perGb: 0.04 },
      { upToGb: 1_048_576, perGb: 0.03 },
      { upToGb: 5_242_880, perGb: 0.025 },
      { perGb: 0.02 },
    ]);
    expect(stepsOf(AWS, 'objectstore').Storage).toEqual([
      { upToGb: 51_200, perGb: 0.023 },
      { upToGb: 512_000, perGb: 0.022 },
      { perGb: 0.021 },
    ]);
    expect(stepsOf(AWS, 'shard').Storage).toEqual([
      { upToGb: 25, perGb: 0 },
      { perGb: 0.25 },
    ]);
    expect(stepsOf(AWS, 'queue').requests).toEqual([
      { upToMillion: 100_000, perMillion: 0.4 },
      { upToMillion: 200_000, perMillion: 0.3 },
      { perMillion: 0.24 },
    ]);
    expect(stepsOf(AWS, 'pubsub').requests).toEqual([
      { upToMillion: 1, perMillion: 0 },
      { perMillion: 0.5 },
    ]);
    expect(stepsOf(AWS, 'apigateway').requests).toEqual([
      { upToMillion: 300, perMillion: 1 },
      { perMillion: 0.9 },
    ]);
    expect(stepsOf(AWS, 'websocket').requests).toEqual([
      { upToMillion: 1_000, perMillion: 1 },
      { perMillion: 0.8 },
    ]);
    expect(stepsOf(AWS, 'region')['DNS queries']).toEqual([
      { upToMillion: 1_000, perMillion: 0.4 },
      { perMillion: 0.2 },
    ]);
  });

  it('Google Cloud', () => {
    expect(stepsOf(GCP, 'cdn')['Cache data transfer out']).toEqual([
      { upToGb: 10_240, perGb: 0.08 },
      { upToGb: 153_600, perGb: 0.055 },
      { upToGb: 1_024_000, perGb: 0.03 },
      { perGb: 0.02 },
    ]);
    expect(stepsOf(GCP, 'apigateway')['API calls']).toEqual([
      { upToMillion: 2, perMillion: 0 },
      { upToMillion: 1_000, perMillion: 3 },
      { perMillion: 1.5 },
    ]);
  });

  it('Azure', () => {
    expect(stepsOf(AZURE, 'cdn')['Data transfer out']).toEqual([
      { upToGb: 10_000, perGb: 0.0825 },
      { upToGb: 50_000, perGb: 0.065002 },
      { upToGb: 150_000, perGb: 0.056001 },
      { upToGb: 500_000, perGb: 0.014083 },
      { upToGb: 1_000_000, perGb: 0.00693 },
      { upToGb: 5_000_000, perGb: 0.005742 },
      { perGb: 0.005404 },
    ]);
    expect(stepsOf(AZURE, 'cdn').Requests).toEqual([
      { upToMillion: 250, perMillion: 0.9 },
      { upToMillion: 1_000, perMillion: 0.81 },
      { upToMillion: 5_000, perMillion: 0.729 },
      { perMillion: 0.6561 },
    ]);
    expect(stepsOf(AZURE, 'objectstore').Storage).toEqual([
      { upToGb: 51_200, perGb: 0.0208 },
      { upToGb: 512_000, perGb: 0.019968 },
      { perGb: 0.019136 },
    ]);
  });

  it('every table is in rising order of where it ends, and ends open', () => {
    for (const v of [AWS, GCP, AZURE]) {
      for (const kind of Object.keys(v.kinds) as NodeKind[]) {
        for (const tiers of Object.values(stepsOf(v, kind))) {
          const ends = (tiers as { upToGb?: number; upToMillion?: number }[]).map(
            (t) => t.upToGb ?? t.upToMillion,
          );
          expect(ends.at(-1)).toBeUndefined();
          const finite = ends.slice(0, -1) as number[];
          expect([...finite].sort((a, b) => a - b)).toEqual(finite);
          expect(new Set(finite).size).toBe(finite.length);
        }
      }
    }
  });

  it('the headline rate is the first paid step', () => {
    const first = (tiers: readonly { perGb?: number; perMillion?: number }[]) =>
      tiers.map((t) => t.perGb ?? t.perMillion).find((r) => (r ?? 0) > 0);
    for (const v of [AWS, GCP, AZURE]) {
      for (const [kind, m] of Object.entries(v.kinds)) {
        for (const c of m?.charges ?? []) {
          if ((c.meter === 'perGb' || c.meter === 'perMillion') && c.tiers) {
            const head = c.meter === 'perGb' ? c.perGb : c.perMillion;
            expect(first(c.tiers as never), `${v.id} ${kind} ${c.label}`).toBe(head);
          }
        }
        if (m?.requests?.tiers) {
          expect(first(m.requests.tiers as never), `${v.id} ${kind} requests`).toBe(
            m.requests.perMillion,
          );
        }
      }
    }
  });
});

describe('tieredMillions', () => {
  const tiers: MillionTier[] = [
    { upToMillion: 300, perMillion: 1 },
    { perMillion: 0.9 },
  ];
  it('bills each step for the part of the volume inside it', () => {
    expect(tieredMillions(0, tiers)).toBe(0);
    expect(tieredMillions(300, tiers)).toBeCloseTo(300, 9);
    expect(tieredMillions(500, tiers)).toBeCloseTo(300 + 200 * 0.9, 9);
    expect(tieredMillions(Number.NaN, tiers)).toBe(0);
  });
});

describe('billing in steps', () => {
  const at = (kind: NodeKind, vendor: Vendor, rps: number, over = {}) =>
    costDesign(
      [node(kind)],
      vendor,
      none,
      { n: rps },
      { assume: { ...DEFAULT_ASSUMPTIONS, ...over } },
    );
  const millions = (rps: number) => (rps * SECONDS_PER_MONTH) / 1_000_000;

  it('prices a per-request product by steps, not at the first rate', () => {
    // API Gateway on AWS: 1,000 rps is about 2,628 million a month
    const m = millions(1_000);
    const bill = at('apigateway', AWS, 1_000);
    const line = bill.requests.find((r) => r.nodeId === 'n')!;
    expect(line.perMonth).toBeCloseTo(300 * 1 + (m - 300) * 0.9, 2);
    expect(line.perMonth).toBeLessThan(m * 1);
    // and it is the same at a low rate: inside the first step it is the flat figure
    const small = at('apigateway', AWS, 10).requests[0]!;
    expect(small.perMonth).toBeCloseTo(millions(10) * 1, 6);
  });

  it('pools a request price across every part that has it, and splits by use', () => {
    const a = { ...node('apigateway'), id: 'a' };
    const b = { ...node('apigateway'), id: 'b' };
    const bill = costDesign([a, b], AWS, none, { a: 600, b: 200 }, {});
    const total = millions(800);
    const want = 300 * 1 + (total - 300) * 0.9;
    const lines = bill.requests;
    expect(lines).toHaveLength(2);
    expect(lines[0]!.perMonth + lines[1]!.perMonth).toBeCloseTo(want, 2);
    const by = Object.fromEntries(lines.map((l) => [l.nodeId, l.perMonth]));
    expect(by.a! / by.b!).toBeCloseTo(3, 6);
  });

  it('applies a free first step, as the price list publishes it', () => {
    // SNS: the first million publishes a month are free
    const bill = at('pubsub', AWS, 1);
    expect(bill.requests[0]!.perMonth).toBeCloseTo((millions(1) - 1) * 0.5, 6);
    // a design that stays inside it pays nothing
    const tiny = costDesign([node('pubsub')], AWS, none, { n: 0.1 }, {});
    expect(tiny.requests[0]!.perMonth).toBe(0);
  });

  it('prices a meter with a quantity by steps: a CDN request and a CDN transfer', () => {
    const bill = at('cdn', AZURE, 800, { payloadKb: 100 });
    const reqs = bill.meters.find((m) => m.charge === 'Requests')!;
    expect(reqs.perMonth).toBeCloseTo(
      tieredMillions(millions(800), [
        { upToMillion: 250, perMillion: 0.9 },
        { upToMillion: 1_000, perMillion: 0.81 },
        { upToMillion: 5_000, perMillion: 0.729 },
        { perMillion: 0.6561 },
      ]),
      4,
    );
    expect(reqs.perMonth).toBeLessThan(millions(800) * 0.9);
  });

  it('prices what is held by steps, across every store', () => {
    const a = { ...node('objectstore'), id: 'a' };
    const b = { ...node('objectstore'), id: 'b' };
    const bill = costDesign(
      [a, b],
      AWS,
      none,
      {},
      { assume: { ...DEFAULT_ASSUMPTIONS, storedGb: 40_000 } },
    );
    const lines = bill.meters.filter((m) => m.charge === 'Storage');
    // 80,000 GB in all: the first 51,200 at $0.023 and the rest at $0.022
    expect(lines[0]!.perMonth + lines[1]!.perMonth).toBeCloseTo(
      51_200 * 0.023 + 28_800 * 0.022,
      4,
    );
    expect(lines[0]!.perMonth).toBeCloseTo(lines[1]!.perMonth, 6);
  });

  it('leaves a line with no steps exactly as it was', () => {
    const flat: Charge = {
      meter: 'perMillion',
      label: 'x',
      pricedOn: '',
      source: '',
      unit: 'u',
      perMillion: 2,
    };
    const v: Vendor = {
      id: 'aws',
      label: 'T',
      kinds: { queue: { product: 'q', charges: [flat] } },
    };
    const bill = costDesign([node('queue')], v, none, { n: 1000 }, {});
    expect(bill.meters[0]!.perMonth).toBeCloseTo(millions(1_000) * 2, 4);
  });
});
