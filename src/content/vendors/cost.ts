import type { NodeConfig, NodeKind, SimNode } from '../../sim/types';
import type { Charge, GbTier, MillionTier, Vendor, VendorSize } from './types';
import { DEFAULT_ASSUMPTIONS, type Assumptions } from '../../sim/costInputs';
import { defaultSizeFor } from './lookup';

/* ------------------------------------------------------------------ *
 * What a design would cost.
 *
 * A system design argument is never only about latency. "Add a read
 * replica" and "buy a bigger box" both fix a queue, and which one is right
 * usually turns on money. Without a price the simulator can only ever
 * teach half the trade.
 *
 * WHAT THIS IS HONEST ABOUT.
 *
 * Every hourly rate comes from a vendor file and carries a source URL. The
 * arithmetic here is just rate times fleet size times hours, which is
 * genuinely how these bills work for compute.
 *
 * What it is NOT is a bill. Real invoices carry storage, egress, backup,
 * support, reserved-instance discounts and free tiers, none of which this
 * models. So the figure is labelled as compute only, everywhere it is
 * shown. An estimate presented as a bill would be the same dishonesty as a
 * derived number presented as a measurement.
 * ------------------------------------------------------------------ */

/**
 * Hours in an average month.
 *
 * 730, not 720. Vendors bill per hour and quote monthly figures on a
 * 730-hour month (365 days / 12), so using 30 days would put every number
 * here about 1.4 percent below the same number on the vendor's own
 * calculator, for no reason anyone could see.
 */
export const HOURS_PER_MONTH = 730;

/**
 * How many of this thing are actually running.
 *
 * The engine already tracks fleet size honestly and differently per kind,
 * so this reads what each kind really uses rather than assuming `instances`
 * everywhere: a shard's fleet is its partition count, a replica set's is
 * its replica count.
 */
export function fleetSize(kind: NodeKind, config: NodeConfig): number {
  // Each field is optional on the type because only some kinds read it, so
  // a missing one means "this kind does not have a fleet" and falls back to
  // a single box rather than to zero.
  const count = (v: number | undefined) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(1, Math.floor(v)) : 1;

  if (kind === 'shard') return count(config.shardCount);
  // A replica set is the primary plus its replicas, which is what you pay
  // for: the primary is a box too.
  if (kind === 'replica') return count(config.replicaCount) + 1;
  return count(config.instances);
}

export interface NodeCost {
  nodeId: string;
  label: string;
  /** The size this price came from, so the reader can check it. */
  sizeName: string;
  fleet: number;
  perHour: number;
  perMonth: number;
}

/** A component billed per request, at the rate it is handling right now. */
export interface RequestCost {
  nodeId: string;
  label: string;
  /** What one billed unit is: "requests", "messages". */
  unit: string;
  /** Billed units a second, as the simulator is serving them now. */
  perSecond: number;
  perMillion: number;
  perMonth: number;
  /** What the figure leaves out. */
  note: string;
}

/** A component billed per request that the simulator cannot count the units of. */
export interface NotCounted {
  nodeId: string;
  label: string;
  note: string;
}

/**
 * One line of the bill that is not an hourly size or a flat per-request rate:
 * a load balancer's capacity units, a bucket's storage, a function's running
 * time. See Charge in types.ts for the meters.
 */
export interface MeterCost {
  nodeId: string;
  label: string;
  /** What the line is called on the vendor's bill. */
  charge: string;
  /** The quantity it was worked out from, in words: "3.2 GB-s a second". */
  detail: string;
  perMonth: number;
  /** True when a stated assumption (payload size, data held) was used. */
  assumed: boolean;
  /** What the line leaves out. */
  note?: string;
}

export interface DesignCost {
  nodes: NodeCost[];
  /** The rest of each bill: see MeterCost. Included in the total. */
  meters: MeterCost[];
  /** Per-request charges, in the same total. Empty without rates. */
  requests: RequestCost[];
  /** Billed per request, with no figure because the unit is not modelled. */
  notCounted: NotCounted[];
  perMonth: number;
  /** Components with no priced size, which the total therefore excludes. */
  unpriced: string[];
}

/** Seconds in the same 730-hour month the hourly figures use. */
export const SECONDS_PER_MONTH = HOURS_PER_MONTH * 3600;

/** What a steady rate of billed units costs over a month. */
export function perMonthAt(perSecond: number, perMillion: number): number {
  return (perSecond * SECONDS_PER_MONTH * perMillion) / 1_000_000;
}

/** What each node is doing now, for the meters that count work done. */
export interface Usage {
  /** Concurrent seconds of running time a second, by node id. */
  busy?: Readonly<Record<string, number>>;
  /** What the reader has said about sizes and data, which the engine lacks. */
  assume?: Readonly<Assumptions>;
  /**
   * Parts that answer a client directly, by node id: the ones whose data to
   * the internet is billed. See internetFacing.
   */
  internet?: ReadonlySet<string>;
  /** Where a part differs from that, by node id. */
  nodeAssume?: Readonly<Record<string, Partial<Assumptions> | undefined>>;
}

/**
 * What each node is doing, from the engine's per-node readings, in the two
 * forms a bill counts it in: requests finished a second, and seconds of
 * running time a second.
 *
 * A lambda reports concurrency, waiting on what it calls included (that time
 * is billed), as `utilization` of its concurrency limit, which the engine
 * smooths over about a second. That is read in preference to `runningNow`,
 * which is the instant and jumps with every burst. Anything else is its
 * completions times how long each takes (Little's law).
 */
export function usageOf(
  nodes: readonly SimNode[],
  stats: Readonly<
    Record<
      string,
      { throughput?: number; runningNow?: number; utilization?: number } | undefined
    >
  >,
): { rates: Record<string, number>; busy: Record<string, number> } {
  const rates: Record<string, number> = {};
  const busy: Record<string, number> = {};
  for (const n of nodes) {
    const st = stats[n.id];
    const t = st?.throughput;
    if (typeof t !== 'number' || !Number.isFinite(t)) continue;
    rates[n.id] = Math.round(t * 10) / 10;
    const limit = n.config.maxConcurrency;
    const smooth =
      typeof st?.utilization === 'number' &&
      Number.isFinite(st.utilization) &&
      typeof limit === 'number' &&
      limit > 0
        ? st.utilization * limit
        : null;
    const running =
      typeof st?.runningNow === 'number' && Number.isFinite(st.runningNow)
        ? (smooth ?? st.runningNow)
        : (t * (n.config.serviceMs ?? 0)) / 1000;
    busy[n.id] = Math.round(Math.max(0, running) * 100) / 100;
  }
  return { rates, busy };
}

/**
 * The parts that answer a client directly: those a client has a connection
 * to. What they send back leaves for the internet, which clouds bill by the
 * gigabyte; a part further in sends to another part of the design instead.
 */
export function internetFacing(
  nodes: readonly SimNode[],
  edges: readonly { from: string; to: string }[] | undefined,
): Set<string> {
  const clients = new Set(nodes.filter((n) => n.kind === 'client').map((n) => n.id));
  const out = new Set<string>();
  for (const e of edges ?? []) if (clients.has(e.from)) out.add(e.to);
  return out;
}

/**
 * What `gb` costs over a month on a price that falls in steps: each step is
 * billed only for the part of the volume that falls inside it.
 */
export function tieredCost(gb: number, tiers: readonly GbTier[]): number {
  return tieredAmount(
    gb,
    tiers.map((t) => ({ upTo: t.upToGb, rate: t.perGb })),
  );
}

/** The same for a price a million, over millions of billed units. */
export function tieredMillions(
  millions: number,
  tiers: readonly MillionTier[],
): number {
  return tieredAmount(
    millions,
    tiers.map((t) => ({ upTo: t.upToMillion, rate: t.perMillion })),
  );
}

/** A step of a price in whatever unit it is billed in, ending at `upTo`. */
interface Step {
  upTo?: number;
  rate: number;
}

function tieredAmount(amount: number, steps: readonly Step[]): number {
  if (!(amount > 0)) return 0;
  let from = 0;
  let total = 0;
  for (const t of steps) {
    if (amount <= from) break;
    const to = t.upTo ?? Infinity;
    total += (Math.min(amount, to) - from) * t.rate;
    from = to;
  }
  return total;
}

/** A line whose price falls in steps, waiting for the month's total over every part. */
interface Pooled {
  node: SimNode;
  /** Lines are pooled when they share this. */
  key: string;
  /** What the line is called on the bill, or the product for a request. */
  label: string;
  amount: number;
  unit: 'GB' | 'million';
  steps: readonly Step[];
  assumed: boolean;
  note?: string;
  /** For a per-request product, what one unit is called; absent for a meter. */
  request?: { unit: string; perMillion: number };
}

const gbSteps = (t: readonly GbTier[]): Step[] =>
  t.map((x) => ({ upTo: x.upToGb, rate: x.perGb }));
const millionSteps = (t: readonly MillionTier[]): Step[] =>
  t.map((x) => ({ upTo: x.upToMillion, rate: x.perMillion }));

/** KB in a GB. Bills count a GB as 2^30 bytes. */
export const KB_PER_GB = 1_048_576;

const fmt = (n: number) =>
  n >= 100 ? Math.round(n).toLocaleString('en-US') : String(Math.round(n * 100) / 100);

/**
 * Work out one line of a bill. Returns null where it cannot be: a running-time
 * charge with no memory size to multiply by.
 */
function meterCost(
  charge: Charge,
  node: SimNode,
  size: VendorSize | null,
  rps: number,
  busy: number,
  a: Readonly<Assumptions>,
): Omit<MeterCost, 'nodeId' | 'label' | 'charge'> | null {
  const note = charge.note;
  switch (charge.meter) {
    case 'hour':
      return {
        perMonth: charge.perHour * HOURS_PER_MONTH,
        detail: 'always on',
        assumed: false,
        note,
      };
    case 'month':
      return { perMonth: charge.perMonth, detail: 'a month', assumed: false, note };
    case 'unitHour': {
      const units =
        charge.units === 'partitions'
          ? Math.max(1, Math.floor(node.config.partitions ?? 1))
          : Math.max(1, Math.ceil(rps / charge.units.perRps));
      return {
        perMonth: units * charge.perHour * HOURS_PER_MONTH,
        detail: `${units} unit${units === 1 ? '' : 's'}`,
        assumed: false,
        note,
      };
    }
    case 'capacity': {
      const gbPerHour = (rps * a.payloadKb * 3600) / KB_PER_GB;
      const units = Math.max(
        rps / charge.rpsPerUnit,
        gbPerHour / charge.gbPerHourPerUnit,
      );
      return {
        perMonth: units * charge.perUnitHour * HOURS_PER_MONTH,
        detail: `${fmt(units)} units at ${fmt(rps)} req/s`,
        assumed: true,
        note,
      };
    }
    case 'busy': {
      if (!size) return null;
      // Seconds of an instance billed a second. Alone, each request is its own
      // instance and the answer is the running time. Where an instance holds up
      // to `sharedBy` requests it is billed while any is running: with steady
      // arrivals an instance carrying c requests on average is idle a share
      // e^-c of the time, so n instances cost n x (1 - e^(-busy / n)).
      let seconds = busy;
      let detail = `${fmt(busy)} running on average`;
      if (charge.sharedBy && busy > 0) {
        const n = Math.max(1, Math.ceil(busy / charge.sharedBy));
        seconds = n * (1 - Math.exp(-busy / n));
        detail = `${fmt(busy)} requests at once on ${n} instance${n === 1 ? '' : 's'}, billed ${fmt(seconds)} a second`;
      }
      const perSecond =
        seconds * size.memory * (charge.perGbSecond ?? 0) +
        seconds * (size.vcpu ?? 0) * (charge.perVcpuSecond ?? 0);
      return {
        perMonth: perSecond * SECONDS_PER_MONTH,
        detail: `${detail}, ${size.name}`,
        assumed: false,
        note,
      };
    }
    case 'perMillion': {
      const share =
        charge.share === 'reads'
          ? a.readShare
          : charge.share === 'writes'
            ? 1 - a.readShare
            : 1;
      const perRequest = charge.unitKb
        ? Math.max(1, Math.ceil(a.payloadKb / charge.unitKb))
        : 1;
      const perSecond = rps * share * perRequest;
      return {
        perMonth: perMonthAt(perSecond, charge.perMillion),
        detail: `${fmt(perSecond)} ${charge.unit} a second`,
        assumed: Boolean(charge.unitKb || charge.share),
        note,
      };
    }
    case 'perMinute': {
      const minutes = rps * a.jobMinutes;
      return {
        perMonth: minutes * SECONDS_PER_MONTH * charge.perMinute,
        detail: `${fmt(minutes)} minutes of media a second`,
        assumed: true,
        note,
      };
    }
    case 'perGb': {
      if (charge.of === 'stored') {
        return {
          perMonth: a.storedGb * charge.perGb,
          detail: `${fmt(a.storedGb)} GB held`,
          assumed: true,
          note,
        };
      }
      const gbPerMonth = (rps * a.payloadKb * SECONDS_PER_MONTH) / KB_PER_GB;
      return {
        perMonth: gbPerMonth * charge.perGb,
        detail: `${fmt(gbPerMonth)} GB a month`,
        assumed: true,
        note,
      };
    }
  }
}

/**
 * Cost a design, given the size chosen for each component.
 *
 * `rates` is the billed units a second each node is serving right now,
 * by node id. Without it nothing is billed per request. The figure is a
 * steady-state projection of the rate at this moment, not a forecast.
 *
 * `sizeOf` returns the size a node is running on, or null where the student
 * has not picked one. A component with no size is NOT guessed at: it is
 * listed as unpriced, because inventing a rate for it would make the total
 * look complete while being wrong by an unknown amount.
 */
export function costDesign(
  nodes: readonly SimNode[],
  vendor: Vendor | null,
  sizeOf: (node: SimNode) => VendorSize | null,
  rates: Readonly<Record<string, number>> = {},
  usage: Usage = {},
): DesignCost {
  const out: NodeCost[] = [];
  const meters: MeterCost[] = [];
  const assume = usage.assume ?? DEFAULT_ASSUMPTIONS;
  const requests: RequestCost[] = [];
  const notCounted: NotCounted[] = [];
  const unpriced: string[] = [];
  const pooled: Pooled[] = [];
  if (!vendor) {
    return { nodes: out, meters, requests, notCounted, perMonth: 0, unpriced: [] };
  }

  for (const node of nodes) {
    const egress = vendor.kinds[node.kind]?.egress;
    const charges: readonly Charge[] | undefined =
      egress && usage.internet?.has(node.id)
        ? [
            ...(vendor.kinds[node.kind]?.charges ?? []),
            { meter: 'perGb', of: 'served', ...egress },
          ]
        : vendor.kinds[node.kind]?.charges;
    if (charges?.length) {
      // A function billed by running time starts at the vendor's own default
      // size when none has been chosen.
      const size = sizeOf(node) ?? defaultSizeFor(node.kind, vendor);
      const rps = Math.max(0, rates[node.id] ?? 0);
      const busy = Math.max(0, usage.busy?.[node.id] ?? 0);
      let lacking = false;
      for (const c of charges) {
        const mine = { ...assume, ...usage.nodeAssume?.[node.id] };
        // Steps are over the month's total of every part: priced together below.
        if (c.meter === 'perGb' && c.tiers?.length) {
          pooled.push({
            node,
            key: `${c.label}|${JSON.stringify(c.tiers)}`,
            label: c.label,
            amount:
              c.of === 'stored'
                ? Math.max(0, mine.storedGb)
                : (rps * mine.payloadKb * SECONDS_PER_MONTH) / KB_PER_GB,
            unit: 'GB',
            steps: gbSteps(c.tiers),
            assumed: true,
            note: c.note,
          });
          continue;
        }
        if (c.meter === 'perMillion' && c.tiers?.length) {
          const share =
            c.share === 'reads'
              ? mine.readShare
              : c.share === 'writes'
                ? 1 - mine.readShare
                : 1;
          const perRequest = c.unitKb
            ? Math.max(1, Math.ceil(mine.payloadKb / c.unitKb))
            : 1;
          pooled.push({
            node,
            key: `${c.label}|${JSON.stringify(c.tiers)}`,
            label: c.label,
            amount: (rps * share * perRequest * SECONDS_PER_MONTH) / 1_000_000,
            unit: 'million',
            steps: millionSteps(c.tiers),
            assumed: Boolean(c.unitKb || c.share),
            note: c.note,
            request: { unit: c.unit, perMillion: c.perMillion },
          });
          continue;
        }
        const m = meterCost(c, node, size, rps, busy, mine);
        if (!m) {
          lacking = true;
          continue;
        }
        meters.push({ nodeId: node.id, label: node.label, charge: c.label, ...m });
      }
      if (lacking) unpriced.push(node.label);
    }
    const billed = vendor.kinds[node.kind]?.requests;
    if (billed) {
      // Billed per request, not per hour: it is neither sized nor "unpriced".
      if (billed.perMillion === null) {
        notCounted.push({ nodeId: node.id, label: node.label, note: billed.note });
      } else {
        const perSecond = Math.max(0, rates[node.id] ?? 0);
        if (billed.tiers?.length) {
          pooled.push({
            node,
            key: `requests|${billed.unit}|${JSON.stringify(billed.tiers)}`,
            label: vendor.kinds[node.kind]?.product ?? node.label,
            amount: (perSecond * SECONDS_PER_MONTH) / 1_000_000,
            unit: 'million',
            steps: millionSteps(billed.tiers),
            assumed: false,
            note: billed.note,
            request: { unit: billed.unit, perMillion: billed.perMillion },
          });
          continue;
        }
        requests.push({
          nodeId: node.id,
          label: node.label,
          unit: billed.unit,
          perSecond,
          perMillion: billed.perMillion,
          perMonth: perMonthAt(perSecond, billed.perMillion),
          note: billed.note,
        });
      }
      continue;
    }
    // A product with a starting size (a search cluster, a function) is priced at
    // it until one is chosen, and listed as an estimate by the caller.
    const size = sizeOf(node) ?? defaultSizeFor(node.kind, vendor);
    if (!size || typeof size.pricePerHour !== 'number') {
      // A client is not a thing you rent, so it is not "unpriced" in the
      // sense of missing data. Only components the vendor actually sells
      // are reported as a gap in the total.
      if (node.kind !== 'client' && vendor.kinds[node.kind] && !charges?.length) {
        unpriced.push(node.label);
      }
      continue;
    }
    const fleet = fleetSize(node.kind, node.config);
    const perHour = size.pricePerHour * fleet;
    out.push({
      nodeId: node.id,
      label: node.label,
      sizeName: size.name,
      fleet,
      perHour,
      perMonth: perHour * HOURS_PER_MONTH,
    });
  }

  // A price in steps is over the month's total, whichever part has the line,
  // so what one part pays per unit depends on the others. Each part is charged
  // its share of the total, by how much it used.
  const groups = new Map<string, Pooled[]>();
  for (const p of pooled) groups.set(p.key, [...(groups.get(p.key) ?? []), p]);
  for (const group of groups.values()) {
    const first = group[0];
    if (!first) continue;
    const total = group.reduce((sum, g) => sum + g.amount, 0);
    const cost = tieredAmount(total, first.steps);
    for (const g of group) {
      const share = total > 0 ? g.amount / total : 0;
      const unit = g.unit === 'GB' ? 'GB' : `million ${g.request?.unit ?? 'units'}`;
      const own = `${fmt(g.amount)} ${unit}`;
      const where =
        group.length > 1 && total > 0
          ? `${own} a month of ${fmt(total)} in all`
          : `${own} a month`;
      if (g.request && g.note !== undefined && g.key.startsWith('requests|')) {
        // A per-request product: listed with the others of its kind.
        requests.push({
          nodeId: g.node.id,
          label: g.node.label,
          unit: g.request.unit,
          perSecond: (g.amount * 1_000_000) / SECONDS_PER_MONTH,
          perMillion: g.request.perMillion,
          perMonth: cost * share,
          note: g.note,
        });
      } else {
        meters.push({
          nodeId: g.node.id,
          label: g.node.label,
          charge: g.label,
          perMonth: cost * share,
          detail: where,
          assumed: g.assumed,
          note: g.note,
        });
      }
    }
  }

  out.sort((a, b) => b.perMonth - a.perMonth);
  requests.sort((a, b) => b.perMonth - a.perMonth);
  meters.sort((a, b) => b.perMonth - a.perMonth);
  return {
    nodes: out,
    meters,
    requests,
    notCounted,
    perMonth:
      out.reduce((sum, n) => sum + n.perMonth, 0) +
      meters.reduce((sum, m) => sum + m.perMonth, 0) +
      requests.reduce((sum, r) => sum + r.perMonth, 0),
    unpriced,
  };
}

/** Money, in the way a reader scans a bill rather than reads a number. */
export function formatMoney(usd: number): string {
  if (usd >= 10_000) return `$${Math.round(usd).toLocaleString('en-US')}`;
  if (usd >= 100) return `$${usd.toFixed(0)}`;
  if (usd >= 1) return `$${usd.toFixed(2)}`;
  // Sub-dollar figures are real for a small instance, and rounding them to
  // $0 would tell a student the thing is free.
  return `$${usd.toFixed(3)}`;
}

/** The caveat, in one place, so it cannot drift between two surfaces. */
export const COST_NOTE =
  'Compute only, at on-demand rates. A real bill also carries storage, network egress, backups and support, and discounts for commitment.';

/** The caveat for the per-request part, kept beside the compute one. */
export const REQUEST_COST_NOTE =
  "Per-request charges are the rate being served now, held for a month. Where the price list has steps, they are over the month's total across every part, with the free first steps the vendor publishes in them; allowances it publishes apart from the steps are not applied (free tiers). They assume the load never changes.";

/** The same caveat when per-request charges are in the total, so it never says "compute only". */
export const COST_NOTE_WITH_METERS =
  'Hourly compute and the charges that follow the load (requests, running time, data), at on-demand list prices. Lines marked ~ rest on sizes you assumed. A real bill also carries traffic between parts and out to the internet unless a line says so, backups and support, free tiers, and discounts for commitment.';

/** The same, for a total that has per-request charges but nothing else. */
export const COST_NOTE_WITH_REQUESTS =
  'Hourly compute and per-request charges, at on-demand rates. A real bill also carries storage, network egress, backups and support, and discounts for commitment.';
