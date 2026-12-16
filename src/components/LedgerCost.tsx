import { useMemo } from 'react';
import type { SimNode, SimSnapshot } from '../sim/types';
import { useVendor } from '../content/vendors/useVendor';
import { sizeKey, useSizes } from '../content/vendors/sizing';
import { SECONDS_PER_MONTH, formatMoney } from '../content/vendors/cost';
import { priceDesign } from '../learn/capacityCost';

/* ==========================================================================
   What the design costs, in the strip of facts under the canvas.

   Two figures, both read at the load the design is carrying right now: the
   cost of a month, and the cost of a million requests served. The second is
   the one that moves when you do something. Raise the load and it falls
   (the same boxes are doing more); add a zone and the first rises while the
   second shows what that bought.

   It is a rate, deliberately not a running total. A run lasts seconds of
   simulated time, so "spent so far" would always be a few cents and teach
   nothing; the figures a reader compares designs by are per month and per
   request.

   A part with no instance size chosen is priced at an estimate (see
   learn/capacityCost.ts) and the figure carries "about" when any are, with
   the reason in its tooltip. This strip is decorative to assistive tech like
   the rest of it, so the same figures are in the capacity dialog.
   ========================================================================== */

export interface LedgerCostProps {
  nodes: readonly SimNode[];
  snapshot: SimSnapshot | null;
}

export function LedgerCost({ nodes, snapshot }: LedgerCostProps) {
  const vendor = useVendor();
  const sizes = useSizes();

  const served: Record<string, number> = {};
  for (const n of nodes) {
    const t = snapshot?.nodes[n.id]?.throughput;
    if (typeof t === 'number' && Number.isFinite(t))
      served[n.id] = Math.round(t * 10) / 10;
  }
  // Rates change every snapshot; the parts of the figure that do not are the
  // sizes, so key on what the reader can change and the rounded rates.
  const rateKey = Object.values(served).join(',');

  const priced = useMemo(
    () =>
      vendor
        ? priceDesign(
            nodes,
            vendor,
            (node) => sizes[sizeKey(vendor.id, node.id)] ?? null,
            served,
          )
        : null,
    // `served` is rebuilt every render; `rateKey` stands for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nodes, vendor, sizes, rateKey],
  );

  if (!vendor) {
    return (
      <span
        className="cv-ledger-cost"
        title="Prices appear once a cloud is chosen. Open Settings and pick one, or use How much can it bear."
      >
        Cost: choose a cloud in Settings
      </span>
    );
  }
  if (!priced || priced.cost.perMonth <= 0) {
    return (
      <span
        className="cv-ledger-cost"
        title="Nothing here has a price: pick an instance size in the inspector."
      >
        Cost: nothing priced yet
      </span>
    );
  }

  const goodput = snapshot?.system.goodputRps ?? 0;
  const requestsPerMonth = goodput * SECONDS_PER_MONTH;
  const perMillion =
    goodput >= 1 ? priced.cost.perMonth / (requestsPerMonth / 1_000_000) : null;
  const about = priced.estimated.length > 0 ? 'about ' : '';
  const why =
    priced.estimated.length > 0
      ? `Estimated: ${priced.estimated.map((e) => `${e.label} as ${e.size}`).join(', ')}. Choose a size in the inspector to price what you mean.`
      : 'Priced at the sizes you chose.';
  const left =
    priced.cost.unpriced.length > 0
      ? ` Not counted: ${priced.cost.unpriced.join(', ')}.`
      : '';

  return (
    <span
      className="cv-ledger-cost"
      title={`${why}${left} Compute only, on demand, at the load now.`}
    >
      Cost {about}
      <span className="cv-ledger-money">{formatMoney(priced.cost.perMonth)}</span>
      /mo
      {perMillion !== null && (
        <>
          , {about}
          <span className="cv-ledger-money">{formatMoney(perMillion)}</span> per million
          requests
        </>
      )}
    </span>
  );
}
