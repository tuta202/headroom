import { deriveFromSize } from '../content/vendors/derive';
import { costDesign, type DesignCost } from '../content/vendors/cost';
import { defaultSizeFor, sizesFor } from '../content/vendors/lookup';
import type { Assumptions } from '../sim/costInputs';
import type { Vendor, VendorSize } from '../content/vendors/types';
import type { SimNode } from '../sim/types';
import { headroom, weakestZone, type CapacityReport } from './capacity';

/* ==========================================================================
   What a design costs next to what it can bear.

   A design that survives losing a zone nearly always costs more than one
   that does not, and "how much more, for how much safety" is the question
   behind most architecture choices. This puts the three numbers side by side:
   the monthly cost, the load it can take, and the load it can still take with
   a zone gone.

   WHERE A PRICE COMES FROM. A component the reader has given an instance size
   is priced at that size. One they have not is priced at the smallest size of
   its kind that has at least as many slots as it is set to, using the same
   rule of thumb the inspector uses to turn a size into slots (one slot per
   vCPU). That is an estimate and is listed as one. A component with nothing
   to price it by is listed as left out, never guessed at.
   ========================================================================== */

export interface PricedDesign {
  cost: DesignCost;
  /** Components priced at an estimated size, with the size used. */
  estimated: { label: string; size: string }[];
}

/**
 * The smallest size with at least as many slots as the component is set to.
 *
 * When even the largest size has fewer, the component is priced as that many
 * of the largest, because a cheaper figure would understate what it costs to
 * have those slots. The name says so: "2 x m6i.2xlarge".
 */
export function estimateSize(node: SimNode, vendor: Vendor): VendorSize | null {
  const priced = sizesFor(node.kind, vendor)
    .map((size) => ({ size, slots: deriveFromSize(node.kind, size)?.capacity ?? null }))
    .filter(
      (s): s is { size: VendorSize; slots: number } =>
        s.slots !== null && typeof s.size.pricePerHour === 'number',
    )
    .sort(
      (a, b) =>
        a.slots - b.slots || (a.size.pricePerHour ?? 0) - (b.size.pricePerHour ?? 0),
    );
  const largest = priced[priced.length - 1];
  if (!largest) return null;
  const want = Math.max(1, node.config.capacity);
  const fit = priced.find((s) => s.slots >= want);
  if (fit) return fit.size;
  const copies = Math.ceil(want / largest.slots);
  return {
    ...largest.size,
    name: `${copies} x ${largest.size.name}`,
    pricePerHour: (largest.size.pricePerHour ?? 0) * copies,
  };
}

/**
 * Price a design at the load it is offered now.
 *
 * `chosen` is the size name the reader picked for a node, or null.
 */
export function priceDesign(
  nodes: readonly SimNode[],
  vendor: Vendor,
  chosen: (node: SimNode) => string | null,
  servedAtOffered: Readonly<Record<string, number>>,
  usage: {
    busy?: Readonly<Record<string, number>>;
    assume?: Readonly<Assumptions>;
    nodeAssume?: Readonly<Record<string, Partial<Assumptions> | undefined>>;
    internet?: ReadonlySet<string>;
  } = {},
): PricedDesign {
  const estimated: PricedDesign['estimated'] = [];
  const cost = costDesign(
    nodes,
    vendor,
    (node) => {
      const name = chosen(node);
      if (name) return sizesFor(node.kind, vendor).find((s) => s.name === name) ?? null;
      // A function billed by running time starts at the vendor's own default
      // size; anything else is sized by the slots it is set to.
      const guess = defaultSizeFor(node.kind, vendor) ?? estimateSize(node, vendor);
      if (!guess) return null;
      estimated.push({ label: node.label, size: guess.name });
      return guess;
    },
    servedAtOffered,
    usage,
  );
  return { cost, estimated };
}

/** The figures a design is compared on, with no vendor words in them. */
export interface Summary {
  /** When this was worked out, for the label on a pinned one. */
  name: string;
  perMonth: number;
  offeredRps: number;
  limitRps: number;
  /** The weakest zone's limit, or null for a design with no zones. */
  zoneLimitRps: number | null;
  zoneLabel: string | null;
  /** Dollars a month for each 1,000 rps the design can take. */
  perThousandRps: number | null;
  /** The same, for what it can still take with its weakest zone down. */
  perThousandRpsSurviving: number | null;
}

export function summarise(
  name: string,
  report: CapacityReport,
  priced: PricedDesign,
  /**
   * The design priced at the load it can take, and with its weakest zone down.
   * Charges that follow the load differ there from the load offered now, and
   * a price for capacity is the price of running at it. Where a report did not
   * keep what each part was doing, the price at the offered load stands in.
   */
  atLimit: { healthy?: PricedDesign; zone?: PricedDesign } = {},
): Summary {
  const weakest = weakestZone(report);
  const limit = report.healthy.rps;
  const zoneLimit = weakest ? weakest.limit.rps : null;
  const per = (rps: number | null, at: PricedDesign): number | null =>
    rps !== null && rps > 0 && at.cost.perMonth > 0
      ? at.cost.perMonth / (rps / 1000)
      : null;
  return {
    name,
    perMonth: priced.cost.perMonth,
    offeredRps: report.offeredRps,
    limitRps: limit,
    zoneLimitRps: zoneLimit,
    zoneLabel: weakest ? weakest.label : null,
    perThousandRps: per(limit, atLimit.healthy ?? priced),
    perThousandRpsSurviving: per(zoneLimit, atLimit.zone ?? priced),
  };
}

/** Does the design still carry what it is offered with its weakest zone down? */
export function survivesZoneLoss(report: CapacityReport): boolean | null {
  const weakest = weakestZone(report);
  if (!weakest) return null;
  return weakest.limit.rps >= loadToCarry(report);
}

/** What a design has to carry: what it is offered, or the peak of a pattern that rises above it. */
export function loadToCarry(report: CapacityReport): number {
  return report.shape?.varies ? report.shape.peakRps : report.offeredRps;
}

export { headroom };
