import type { NodeKind } from '../../sim/types';

/* ------------------------------------------------------------------ *
 * Cloud vendor mode.
 *
 * A student learning system design meets "load balancer" first and "ALB"
 * second, which is the right order: the concept survives a decade, the
 * product name does not. Generic therefore stays the default, and a vendor
 * is something you switch on once the idea has landed.
 *
 * WHAT THIS DATA IS, AND IS NOT.
 *
 * Everything in the vendor files beside this one is PUBLISHED SPEC: a vCPU
 * count, a memory figure, a price, each with the URL it came from and the
 * date it was read. Those are facts, and AGENTS.md requires them to be
 * true.
 *
 * What is NOT a fact is how a vCPU count becomes the engine's `capacity`
 * and `serviceMs`. No vendor publishes "this instance serves N concurrent
 * requests at M milliseconds", because the answer depends entirely on what
 * the software is doing. Any mapping is a MODEL, and this project's whole
 * point is to not dress a model up as a measurement.
 *
 * So the two are kept apart on purpose. Specs are cited. The derivation
 * lives in one documented function, is labelled as derived wherever it is
 * shown, and a reader who wants the real behaviour is told to set the
 * knobs themselves.
 * ------------------------------------------------------------------ */

export type VendorId = 'generic' | 'aws' | 'gcp' | 'azure';

/** A published hardware size. Every field here is quotable. */
export interface VendorSize {
  /** Exactly as the vendor writes it, e.g. `db.r6g.large`. */
  name: string;
  /**
   * Absent where the vendor does not publish one in readable text. Azure
   * Managed Redis states its per-SKU vCPU counts only inside an image, so
   * those sizes omit this rather than carry a guessed number. `derive.ts`
   * already treats a missing count as "nothing honest to say".
   */
  vcpu?: number;
  /** In the vendor's OWN unit. AWS and Azure publish GiB, GCP publishes GB. */
  memory: number;
  memoryUnit: 'GiB' | 'GB';
  /**
   * Network as PUBLISHED, kept as text.
   *
   * AWS says "Up to 10 Gigabit" for burstable classes and Azure publishes an
   * "expected" figure. Turning either into a number would quietly convert a
   * ceiling or an estimate into a promise.
   */
  network?: string;
  maxIops?: number;
  maxConnections?: number;
  /** On-demand, in the region named by the vendor file. */
  pricePerHour?: number;
  /** ISO date the price was read. Prices change; a stale one should show it. */
  pricedOn?: string;
  /** Where every number above came from. */
  source: string;
}

/**
 * One line of a product's bill, beyond an hourly size and a flat per-request
 * rate. A product can have several (a load balancer is an hourly fee plus a
 * capacity unit; a bucket is storage plus two classes of request), and each
 * names the meter it is read from, so the cost layer knows what to count.
 *
 * The meters, and what they are read from:
 *   hour      a fixed hourly fee for the one component, whatever the load
 *   month     a fixed monthly fee
 *   unitHour  units rented by the hour: shards, throughput units
 *   capacity  units billed by the hour for the load carried, the larger of
 *             several dimensions (a load balancer's capacity unit)
 *   busy      time spent working, as GB-seconds and/or vCPU-seconds: a
 *             function or a container that is billed only while it runs, once
 *             for an instance however many requests it holds
 *   perMillion units of work, a price a million: requests, and units a request
 *             is more than one of (a read unit covers 4 KB)
 *   perGb     data: moved out (served) or kept (stored)
 *   perMinute media processed, by the minute, for a job of the assumed length
 *
 * Quantities the simulator has no model of (how big a response is, how much a
 * store holds) are read from the reader's stated assumptions, and a line that
 * used one is marked so the total can say it is approximate.
 */
export type Charge = {
  /** What the line is called on a bill. */
  label: string;
  /** ISO date of the price list the rate came from. */
  pricedOn: string;
  source: string;
  /** What the line leaves out, or what it assumes. */
  note?: string;
} & (
  | { meter: 'hour'; perHour: number }
  | { meter: 'month'; perMonth: number }
  | {
      meter: 'unitHour';
      perHour: number;
      /** Where the count comes from: the partitions set, or one per this many a second. */
      units: 'partitions' | { perRps: number };
    }
  | {
      meter: 'capacity';
      perUnitHour: number;
      /** A unit carries this many requests a second... */
      rpsPerUnit: number;
      /** ...or this many gigabytes an hour; the bill is for the larger count. */
      gbPerHourPerUnit: number;
    }
  | {
      meter: 'busy';
      perGbSecond?: number;
      perVcpuSecond?: number;
      /**
       * An instance serves up to this many requests at once and is billed for
       * the time any of them is running, not for each one. Absent where each
       * request has an instance to itself (a Lambda), and billed for its own
       * time.
       */
      sharedBy?: number;
    }
  | {
      meter: 'perMillion';
      perMillion: number;
      /** What one billed unit is, in the words of the price list. */
      unit: string;
      /** A request is this many units for every this many KB of payload. */
      unitKb?: number;
      /** Billed only on this share of requests. */
      share?: 'reads' | 'writes';
      /**
       * Steps over the month's total of this line across every part that has
       * it. `perMillion` is the first step, shown as the headline rate; with
       * steps present they are what is billed.
       */
      tiers?: readonly MillionTier[];
    }
  | {
      meter: 'perGb';
      perGb: number;
      of: 'served' | 'stored';
      /**
       * Data served is priced in steps over the month's whole total, shared by
       * every part that serves it. `perGb` is the first paid step, shown as the
       * headline rate; with steps present they are what is billed.
       */
      tiers?: readonly GbTier[];
    }
  /** Media processed, by the minute: each request is a job of the assumed length. */
  | { meter: 'perMinute'; perMinute: number }
);

/**
 * One step of a price that falls as the month's volume grows. `upToGb` is where
 * the step ends, counted from zero over the whole month; the last step has none.
 */
export interface GbTier {
  upToGb?: number;
  perGb: number;
}

/**
 * The same for a price a million: `upToMillion` is where the step ends, in
 * millions of billed units over the month, counted from zero.
 */
export interface MillionTier {
  upToMillion?: number;
  perMillion: number;
}

/** What one component kind is called at this vendor, and how it can be sized. */
export interface VendorMapping {
  /** The product name a student would see in the console. */
  product: string;
  /**
   * The same product in as few words as it is commonly said, for a narrow
   * rail where the full name truncates ("RDS", not "Amazon RDS"). Absent
   * means `product` is already short enough.
   */
  short?: string;
  /**
   * Why this product and not the vendor's other one. Present only where the
   * choice is genuinely arguable, so its presence means something.
   */
  note?: string;
  /**
   * Other products of the same vendor that a student could fairly put in this
   * box, each with why it is not the default. A box labelled "database" can
   * be RDS or Aurora, and naming only one would teach that the other does not
   * exist. Shown beneath the note; never changes the simulation.
   */
  alsoSold?: readonly { product: string; note: string }[];
  /**
   * How this product is billed per request, for one that has no hourly size:
   * a function, a gateway, a queue. `perMillion` is dollars per million
   * requests at the vendor's first price tier (the steps, if the price list has them, are in `tiers`), or null where the product is
   * billed per request but the simulator cannot count the billed unit (a
   * DynamoDB read unit depends on item size, which is not modelled), in which
   * case `note` says so and nothing is added to the total. Free tiers are not
   * applied.
   */
  requests?: {
    perMillion: number | null;
    /** What one billed unit is, in the words of the vendor's price list. */
    unit: string;
    /**
     * Steps over the month's total, across every part of this product.
     * `perMillion` is the first step; with steps present they are billed.
     */
    tiers?: readonly MillionTier[];
    /** What the figure leaves out, or why there is no figure. */
    note: string;
    /** ISO date of the price list the rate came from. */
    pricedOn: string;
    source: string;
  };
  /**
   * The vendor's own monitoring names for this product, each beside the
   * simulator reading it stands nearest to. Only names read from the vendor's
   * documentation, with the page they came from. A name whose meaning differs
   * from the simulator's reading says so, because a student who learns that
   * "busy" is CPU will be wrong the first time the two disagree.
   */
  metrics?: {
    source: string;
    namespace: string;
    names: readonly { name: string; reading: string }[];
  };
  /** Sizes worth offering. Absent where the vendor does not expose sizing. */
  sizes?: VendorSize[];
  /**
   * The size a product is priced at when none has been chosen, for one billed
   * by time spent working, where the vendor itself starts you at a default.
   * Named by `name` in `sizes`.
   */
  defaultSize?: string;
  /** The rest of the bill: see Charge. Counted in the total. */
  charges?: readonly Charge[];
  /**
   * What it costs to send data to the internet from this product, billed to
   * the part that answers a client directly. Counted only for such a part, at
   * the request size the reader has stated.
   */
  egress?: Pick<
    Extract<Charge, { meter: 'perGb' }>,
    'label' | 'note' | 'pricedOn' | 'source'
  > & {
    perGb: number;
    tiers?: readonly GbTier[];
  };
  /**
   * Another kind whose `sizes` this one sells, for a product that is the same
   * hardware in a different role: an AWS worker is an EC2 instance, exactly
   * like a service. Pointing at the list instead of copying it keeps the two
   * from drifting. Read sizes through `sizesFor`, which follows this.
   */
  sizesFrom?: NodeKind;
}

export interface Vendor {
  id: VendorId;
  /** How the vendor writes its own name. */
  label: string;
  /** The region every price in this file is quoted in. */
  region?: string;
  kinds: Partial<Record<NodeKind, VendorMapping>>;
}
