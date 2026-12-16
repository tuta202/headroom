import { useMemo } from 'react';
import type { NodeConfig, NodeKind } from '../sim/types';
import { useVendor } from '../content/vendors/useVendor';
import { mappingFor, sizesFor } from '../content/vendors/lookup';
import { DERIVED_NOTE, applySize, isSizedKind } from '../content/vendors/derive';
import { setSize, sizeKey, useSizes } from '../content/vendors/sizing';
import { setNodeAssumption, useCostState } from '../content/vendors/assumptions';
import { ASSUMPTION_LIMITS, type Assumptions } from '../sim/costInputs';
import type { Charge } from '../content/vendors/types';
import './VendorPanel.css';

/* ==========================================================================
   What this component is called at the chosen vendor, and how big it is.

   Only rendered when a vendor is chosen. On generic it is absent entirely
   rather than empty, because a student learning what a load balancer IS
   should not have a panel asking them to pick an instance class for it.

   THE HONESTY RULE. Every spec shown here is published and linked. The
   capacity a size implies is NOT published by anyone, so it is labelled as
   ours wherever it appears. That labelling is the feature; without it this
   panel would be the app quietly inventing numbers, which is the exact
   thing it exists to argue against.
   ========================================================================== */

export interface VendorPanelProps {
  nodeId: string;
  kind: NodeKind;
  config: NodeConfig;
  onChange: (patch: Partial<NodeConfig>) => void;
}

/** What each stated figure is, and the part of a bill that reads it. */
const FIELDS: {
  key: keyof Assumptions;
  label: string;
  unit: string;
  percent?: boolean;
  uses: (c: Charge) => boolean;
}[] = [
  {
    key: 'payloadKb',
    label: 'Size of a request',
    unit: 'KB',
    uses: (c) =>
      c.meter === 'capacity' ||
      (c.meter === 'perGb' && c.of === 'served') ||
      (c.meter === 'perMillion' && c.unitKb !== undefined),
  },
  {
    key: 'storedGb',
    label: 'Data held',
    unit: 'GB',
    uses: (c) => c.meter === 'perGb' && c.of === 'stored',
  },
  {
    key: 'readShare',
    label: 'Share of reads',
    unit: '%',
    percent: true,
    uses: (c) => c.meter === 'perMillion' && c.share !== undefined,
  },
  {
    key: 'jobMinutes',
    label: 'Length of a job',
    unit: 'min',
    uses: (c) => c.meter === 'perMinute',
  },
];

/**
 * The figures this part's bill rests on that the simulator does not know, each
 * left blank to use the shared figure from Settings. Only the ones this
 * product's bill reads are offered.
 */
function BilledOn({ nodeId, charges }: { nodeId: string; charges: readonly Charge[] }) {
  const state = useCostState();
  const fields = FIELDS.filter((f) => charges.some(f.uses));
  if (fields.length === 0) return null;
  return (
    <div className="vp-billed">
      <p className="label vp-eyebrow">This part is billed on</p>
      {fields.map((f) => {
        const own = state.nodes[nodeId]?.[f.key];
        const shared = state.assume[f.key];
        const show = (n: number) => String(f.percent ? Math.round(n * 100) : n);
        const lim = ASSUMPTION_LIMITS[f.key];
        return (
          <label key={f.key} className="vp-field">
            <span className="vp-label">{f.label}</span>
            <span className="vp-number">
              <input
                className="vp-select vp-number-input"
                type="number"
                inputMode="decimal"
                step="any"
                min={f.percent ? lim.min * 100 : lim.min}
                max={f.percent ? lim.max * 100 : lim.max}
                value={own === undefined ? '' : show(own)}
                placeholder={show(shared)}
                aria-label={`${f.label}, ${f.unit}. Blank uses the shared figure, ${show(shared)}.`}
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  if (raw === '') return setNodeAssumption(nodeId, f.key, null);
                  const n = Number(raw);
                  if (Number.isFinite(n)) {
                    setNodeAssumption(nodeId, f.key, f.percent ? n / 100 : n);
                  }
                }}
              />
              <span className="vp-unit">{f.unit}</span>
            </span>
          </label>
        );
      })}
      <p className="vp-derived">
        Blank uses the figure in Settings. The simulator does not know these, so the
        cost marks what rests on them with ~.
      </p>
    </div>
  );
}

export function VendorPanel({ nodeId, kind, config, onChange }: VendorPanelProps) {
  const vendor = useVendor();
  const mapping = useMemo(() => mappingFor(kind, vendor), [kind, vendor]);
  const sizes_ = useSizes();
  const chosen = vendor ? (sizes_[sizeKey(vendor.id, nodeId)] ?? null) : null;

  if (!vendor || !mapping) return null;

  // What its bill reads, including the data it sends to the internet when it
  // is the part that answers a client.
  const billed: readonly Charge[] = [
    ...(mapping.charges ?? []),
    ...(mapping.egress
      ? [{ meter: 'perGb' as const, of: 'served' as const, ...mapping.egress }]
      : []),
  ];
  const sizes = sizesFor(kind, vendor);
  const sizeable = isSizedKind(kind) && sizes.length > 0;

  return (
    <section className="vp" aria-label={`${vendor.label} details`}>
      <p className="label vp-eyebrow">On {vendor.label}</p>
      <p className="vp-product">{mapping.product}</p>
      {mapping.note && <p className="vp-note">{mapping.note}</p>}
      {mapping.alsoSold && mapping.alsoSold.length > 0 && (
        <ul className="vp-also" aria-label={`Other ${vendor.label} products for this`}>
          {mapping.alsoSold.map((a) => (
            <li key={a.product}>
              <span className="vp-also-name">{a.product}.</span> {a.note}
            </li>
          ))}
        </ul>
      )}

      {mapping.metrics && (
        <div className="vp-metrics">
          <p className="label vp-eyebrow">Monitoring names</p>
          <p className="vp-source">
            Namespace <code>{mapping.metrics.namespace}</code>.{' '}
            <a href={mapping.metrics.source} target="_blank" rel="noreferrer noopener">
              Source
            </a>
            .
          </p>
          <ul className="vp-also">
            {mapping.metrics.names.map((m) => (
              <li key={m.name}>
                <code className="vp-also-name">{m.name}</code> {m.reading}
              </li>
            ))}
          </ul>
        </div>
      )}

      {billed.length > 0 && <BilledOn nodeId={nodeId} charges={billed} />}

      {sizes.length > 0 && (
        <>
          <label className="vp-field">
            <span className="vp-label">Size</span>
            {/* Uncontrolled on purpose. A size is an ACTION, not a stored
                property: picking one writes a capacity and the component
                then belongs to the student, who may tune it further. Binding
                the select to a value would either fight that edit or claim
                the component is still "a db.r6g.large" after they changed
                it, and neither is true. */}
            <select
              className="vp-select"
              value={chosen ?? ''}
              onChange={(e) => {
                const picked = sizes.find((s) => s.name === e.target.value);
                if (!picked) return;
                // Remembered so the design can be priced and so the choice
                // survives a reload. The engine never sees this: it only
                // ever learns the capacity written below.
                setSize(vendor.id, nodeId, picked.name);
                // Only the fields the derivation is willing to speak to.
                // applySize returns the config untouched for a kind or a
                // size it cannot honestly size, so an unsizeable pick is a
                // no-op rather than a silent zero.
                const next = applySize(kind, config, picked);
                if (next !== config) onChange({ capacity: next.capacity });
              }}
            >
              <option value="">Choose a size</option>
              {sizes.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name}
                  {s.vcpu ? ` · ${s.vcpu} vCPU` : ''} · {s.memory} {s.memoryUnit}
                  {s.pricePerHour ? ` · $${s.pricePerHour}/h` : ''}
                </option>
              ))}
            </select>
          </label>

          {sizeable ? (
            <p className="vp-derived">{DERIVED_NOTE}</p>
          ) : (
            /* A size is shown for its published specs and its price, but
               nothing about it changes the simulation, and saying so is
               better than letting a reader assume the picker did something. */
            <p className="vp-derived">
              These sizes are for their published specs and prices. This kind is not
              limited by an instance size, so picking one changes nothing in the
              simulation.
            </p>
          )}

          <p className="vp-source">
            Specs and prices published by {vendor.label}
            {vendor.region ? ` for ${vendor.region}` : ''}.{' '}
            <a href={sizes[0]!.source} target="_blank" rel="noreferrer noopener">
              Source
            </a>
            {sizes[0]!.pricedOn ? `, read ${sizes[0]!.pricedOn}` : ''}.
          </p>
        </>
      )}
    </section>
  );
}
