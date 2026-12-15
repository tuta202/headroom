import { memo, useMemo } from 'react';
import type { SimNode } from '../sim/types';
import { useVendor } from '../content/vendors/useVendor';
import { sizeKey, useSizes } from '../content/vendors/sizing';
import { sizesFor } from '../content/vendors/lookup';
import {
  COST_NOTE,
  COST_NOTE_WITH_REQUESTS,
  REQUEST_COST_NOTE,
  costDesign,
  formatMoney,
} from '../content/vendors/cost';
import './Cost.css';

/* ==========================================================================
   What this design would cost to run.

   WHY IT EXISTS. "Add a read replica" and "buy a bigger box" both drain a
   queue, and which one is right almost always turns on money. A simulator
   that only reports latency can argue one half of a real design review.

   Only shown once a vendor is chosen, because on generic there are no
   prices and an empty panel teaches nothing. And only ever labelled as
   compute at on-demand rates: the difference between an estimate and a bill
   is exactly the kind of gap this project refuses to paper over.
   ========================================================================== */

export interface CostProps {
  nodes: readonly SimNode[];
  /**
   * Requests a second each node is completing now, by id, for the components
   * billed per request. Omitted, only the hourly ones are priced.
   */
  rates?: Readonly<Record<string, number>>;
}

/** A rate as it is read on a bill line: "240 req/s", "0.4 req/s". */
function formatRate(perSecond: number, unit: string): string {
  const n = perSecond >= 10 ? Math.round(perSecond) : Math.round(perSecond * 10) / 10;
  return `${n.toLocaleString('en-US')} ${unit}/s`;
}

export const Cost = memo(function Cost({ nodes, rates }: CostProps) {
  const vendor = useVendor();
  const sizes = useSizes();

  const cost = useMemo(
    () =>
      costDesign(
        nodes,
        vendor,
        (node) => {
          if (!vendor) return null;
          const name = sizes[sizeKey(vendor.id, node.id)];
          if (!name) return null;
          return sizesFor(node.kind, vendor).find((s) => s.name === name) ?? null;
        },
        rates,
      ),
    [nodes, vendor, sizes, rates],
  );

  if (!vendor) return null;

  const priced = cost.nodes.length > 0 || cost.requests.length > 0;

  return (
    <section className="ct" aria-label="Estimated cost">
      <header className="mx-head">
        <span className="label mx-eyebrow">Monthly cost</span>
        {priced && (
          <span className="mx-head-right">
            <span className="mx-readout-wrap">
              <span className="num num-lg mx-readout">
                {formatMoney(cost.perMonth)}
              </span>
              <span className="unit mx-unit">/mo</span>
            </span>
          </span>
        )}
      </header>

      {!priced ? (
        <p className="ct-empty">
          Pick an instance size for a component in the inspector, or add one billed per
          request, and its cost will appear here.
        </p>
      ) : (
        <>
          <ol className="ct-rows">
            {cost.nodes.map((n) => (
              <li key={n.nodeId} className="ct-row">
                <span className="ct-name" title={n.label}>
                  {n.label}
                </span>
                <span className="ct-size">
                  {n.sizeName}
                  {n.fleet > 1 ? ` x${n.fleet}` : ''}
                </span>
                <span className="num ct-money">{formatMoney(n.perMonth)}</span>
              </li>
            ))}
          </ol>

          {cost.requests.length > 0 && (
            <ol className="ct-rows" aria-label="Billed per request">
              {cost.requests.map((r) => (
                <li key={r.nodeId} className="ct-row" title={r.note}>
                  <span className="ct-name">{r.label}</span>
                  <span className="ct-size">{formatRate(r.perSecond, r.unit)}</span>
                  <span className="num ct-money">{formatMoney(r.perMonth)}</span>
                </li>
              ))}
            </ol>
          )}

          {cost.notCounted.length > 0 && (
            <ul className="ct-unpriced ct-notcounted">
              {cost.notCounted.map((n) => (
                <li key={n.nodeId}>
                  Not counted, {n.label}: {n.note}
                </li>
              ))}
            </ul>
          )}

          {cost.unpriced.length > 0 && (
            /* Said out loud. A total that quietly skips three components
               looks complete and is wrong by an unknown amount, which is
               worse than a total that admits what it left out. */
            <p className="ct-unpriced">
              Not counted, no size chosen: {cost.unpriced.join(', ')}.
            </p>
          )}

          <p className="ct-note">
            {cost.requests.length > 0 ? COST_NOTE_WITH_REQUESTS : COST_NOTE}
          </p>
          {cost.requests.length > 0 && <p className="ct-note">{REQUEST_COST_NOTE}</p>}
        </>
      )}
    </section>
  );
});
