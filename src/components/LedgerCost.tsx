import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { SimEdge, SimNode, SimSnapshot } from '../sim/types';
import { useVendor } from '../content/vendors/useVendor';
import { sizeKey, useSizes } from '../content/vendors/sizing';
import {
  SECONDS_PER_MONTH,
  formatMoney,
  internetFacing,
  usageOf,
} from '../content/vendors/cost';
import { useCostState } from '../content/vendors/assumptions';
import { priceDesign } from '../learn/capacityCost';

/* ==========================================================================
   What the design costs, in the strip of facts under the canvas.

   Two figures, both read at the load the design is carrying right now: the
   cost of a month, and the cost of a million requests served. The second is
   the one that moves when you do something. Raise the load and it falls
   (the same boxes are doing more); add a zone and the first rises while the
   second shows what that bought.

   Beside them, what the run has cost so far: the rate at each moment added
   up over simulated time, from the last start. It is small (a run lasts
   seconds) and is there to show the meter running; the two rates above are
   what to compare designs by. It restarts when the clock goes back, which is
   what Reset and a new design do.

   A part with no instance size chosen is priced at an estimate (see
   learn/capacityCost.ts) and the figure carries "about" when any are, with
   the reason in its tooltip. This strip is decorative to assistive tech like
   the rest of it, so the same figures are in the capacity dialog.
   ========================================================================== */

export interface LedgerCostProps {
  nodes: readonly SimNode[];
  /** Which part answers which, for the data that leaves for the internet. */
  edges?: readonly SimEdge[];
  snapshot: SimSnapshot | null;
}

export function LedgerCost({ nodes, edges, snapshot }: LedgerCostProps) {
  const vendor = useVendor();
  const sizes = useSizes();

  const inputs = useCostState();
  const assume = inputs.assume;
  const { rates: served, busy } = usageOf(nodes, snapshot?.nodes ?? {});
  const internet = useMemo(() => internetFacing(nodes, edges), [nodes, edges]);
  // Rates change every snapshot; the parts of the figure that do not are the
  // sizes, so key on what the reader can change and the rounded rates.
  const rateKey = `${Object.values(served).join(',')}|${Object.values(busy).join(',')}`;

  const priced = useMemo(
    () =>
      vendor
        ? priceDesign(
            nodes,
            vendor,
            (node) => sizes[sizeKey(vendor.id, node.id)] ?? null,
            served,
            { busy, assume, nodeAssume: inputs.nodes, internet },
          )
        : null,
    // `served` and `busy` are rebuilt every render; `rateKey` stands for them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nodes, vendor, sizes, inputs, internet, rateKey],
  );

  // Spent so far: the rate now, over the simulated time since the last
  // snapshot. Guarded by the clock so a repeat render adds nothing.
  const spent = useRef({ at: 0, usd: 0 });
  const nowMs = snapshot?.system.timeMs ?? 0;
  if (nowMs < spent.current.at) spent.current = { at: nowMs, usd: 0 };
  else if (nowMs > spent.current.at) {
    const perSecond = priced ? priced.cost.perMonth / SECONDS_PER_MONTH : 0;
    spent.current = {
      at: nowMs,
      usd: spent.current.usd + (perSecond * (nowMs - spent.current.at)) / 1000,
    };
  }

  // The breakdown opens on hover. It is drawn in a portal because the strip
  // clips what does not fit, and sits at the chip's own edge.
  const [anchor, setAnchor] = useState<DOMRect | null>(null);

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
  const assumedAny = priced.cost.meters.some((m) => m.assumed);
  const about = priced.estimated.length > 0 || assumedAny ? 'about ' : '';
  const estimated = new Set(priced.estimated.map((e) => e.label));
  const parts: {
    key: string;
    label: string;
    detail: string;
    perMonth: number;
    assumed?: boolean;
  }[] = [
    ...priced.cost.nodes.map((n) => ({
      key: `n:${n.nodeId}`,
      label: n.label,
      detail:
        `${n.fleet > 1 ? `${n.fleet} x ` : ''}${n.sizeName}` +
        (estimated.has(n.label) ? ' (estimated)' : ''),
      perMonth: n.perMonth,
    })),
    ...priced.cost.meters.map((m, i) => ({
      key: `m:${m.nodeId}:${i}`,
      label: m.label,
      detail: `${m.charge}, ${m.detail}`,
      perMonth: m.perMonth,
      assumed: m.assumed,
    })),
    ...priced.cost.requests.map((r) => ({
      key: `r:${r.nodeId}`,
      label: r.label,
      detail: `${Math.round(r.perSecond)} ${r.unit} a second`,
      perMonth: r.perMonth,
    })),
  ].sort((a, b) => b.perMonth - a.perMonth);
  const left = [...priced.cost.unpriced, ...priced.cost.notCounted.map((n) => n.label)];

  const open = (e: { currentTarget: Element }) =>
    setAnchor(e.currentTarget.getBoundingClientRect());

  return (
    <span
      className="cv-ledger-cost"
      onMouseEnter={open}
      onMouseLeave={() => setAnchor(null)}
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
      , {about}
      <span className="cv-ledger-money">{formatMoney(spent.current.usd)}</span> spent
      {anchor &&
        createPortal(
          <span
            className="cv-cost-pop"
            style={{ left: anchor.left, bottom: window.innerHeight - anchor.top + 12 }}
          >
            <span className="cv-cost-title">Each part, a month</span>
            {parts.map((p) => (
              <span className="cv-cost-row" key={p.key}>
                <span className="cv-cost-name">{p.label}</span>
                <span className="cv-cost-detail">{p.detail}</span>
                <span className="cv-cost-amount">
                  {p.assumed ? '~' : ''}
                  {formatMoney(p.perMonth)}
                </span>
              </span>
            ))}
            <span className="cv-cost-row cv-cost-total">
              <span className="cv-cost-name">Total</span>
              <span className="cv-cost-detail" />
              <span className="cv-cost-amount">
                {formatMoney(priced.cost.perMonth)}
              </span>
            </span>
            {assumedAny && (
              <span className="cv-cost-note">
                ~ uses what you assumed: {assume.payloadKb} KB a request,{' '}
                {assume.storedGb} GB held per store,{' '}
                {Math.round(assume.readShare * 100)}% reads, {assume.jobMinutes} min a
                job. Change them in Settings, or for one part in the inspector.
              </span>
            )}
            {left.length > 0 && (
              <span className="cv-cost-note">Not counted: {left.join(', ')}.</span>
            )}
            <span className="cv-cost-note">
              {priced.estimated.length > 0
                ? 'Parts marked estimated have no size chosen; pick one in the inspector to price what you mean. '
                : 'Priced at the sizes you chose. '}
              {priced.cost.meters.length > 0
                ? 'On demand at list prices, with no free tiers or discounts. Data moved between parts, out to the internet and backups are not counted unless a line says so.'
                : 'Compute only, on demand.'}{' '}
              The rates are at the load now; spent is the total since the run started.
            </span>
          </span>,
          document.body,
        )}
    </span>
  );
}
