import { useCostState } from '../content/vendors/assumptions';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { presenceEnd, usePresence } from './presence';
import { CloseButton } from './CloseButton';
import { trapTab } from './trapTab';
import { formatMs } from './format';
import type { CapacityFromWorker, CapacityToWorker } from '../capacity.worker';
import { setPreference } from '../content/preferences';
import { useVendor } from '../content/vendors/useVendor';
import { sizeKey, useSizes } from '../content/vendors/sizing';
import {
  COST_NOTE,
  COST_NOTE_WITH_METERS,
  formatMoney,
  internetFacing,
} from '../content/vendors/cost';
import {
  DEFAULT_SLO,
  capacityReport,
  headroom,
  weakestZone,
  zonesOf,
  type CapacityReport,
  type Limit,
  type ReportProgress,
  type Slo,
} from '../learn/capacity';
import { explain } from '../learn/capacityExplain';
import {
  priceDesign,
  summarise,
  survivesZoneLoss,
  type Summary,
} from '../learn/capacityCost';
import type { Topology } from '../sim/types';
import './Review.css';
import './Capacity.css';

/* ==========================================================================
   How much it can bear, and what that costs.

   A dialog, like the design review: worked out on request, read, and then the
   reader goes and changes something. It plays the design at rising load (see
   learn/capacity.ts), so it takes a few seconds, and it says what it did.
   ========================================================================== */

export interface CapacityProps {
  open: boolean;
  onClose: () => void;
  topology: Topology;
  /** Select these parts on the canvas, so the inspector and the view follow. */
  onShow: (ids: readonly string[]) => void;
}

type Phase =
  | { at: 'idle' }
  | { at: 'running'; progress: ReportProgress }
  | { at: 'done'; report: CapacityReport; design: Topology };

/** Slice a generator across timers so the page stays responsive. */
const SLICE_MS = 12;

const rps = (n: number): string => `${Math.round(n).toLocaleString('en-US')} rps`;

function describeLimit(limit: Limit): string {
  if (limit.status === 'none') return 'No load is safe';
  if (limit.status === 'beyond') return `More than ${rps(limit.rps)}`;
  return rps(limit.rps);
}

export function Capacity({ open, onClose, topology, onShow }: CapacityProps) {
  const { mounted, closing, unmount } = usePresence(open);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [slo, setSlo] = useState<Slo>(DEFAULT_SLO);
  const [phase, setPhase] = useState<Phase>({ at: 'idle' });
  const [pinned, setPinned] = useState<Summary | null>(null);
  const run = useRef(0);

  useEffect(() => {
    if (!open) return;
    const opener =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const card = cardRef.current;
    card?.focus();
    return () => {
      const active = document.activeElement;
      if (!active || active === document.body || card?.contains(active)) {
        opener?.focus();
      }
    };
  }, [open]);

  // Leaving cancels a run in progress; a result is kept until the design changes.
  useEffect(() => {
    if (!open) run.current += 1;
  }, [open]);

  const worker = useRef<Worker | null>(null);

  // A worker is dropped with the dialog, so a run never outlives it.
  useEffect(() => {
    if (open) return;
    worker.current?.terminate();
    worker.current = null;
  }, [open]);
  useEffect(
    () => () => {
      worker.current?.terminate();
      worker.current = null;
    },
    [],
  );

  const start = useCallback(() => {
    const token = ++run.current;
    const design = structuredClone(topology);
    setPhase({ at: 'running', progress: { step: 'Starting', done: 0, total: 1 } });

    if (typeof Worker !== 'undefined') {
      try {
        worker.current?.terminate();
        const w = new Worker(new URL('../capacity.worker.ts', import.meta.url), {
          type: 'module',
        });
        worker.current = w;
        w.onmessage = (e: MessageEvent<CapacityFromWorker>) => {
          if (token !== run.current) return;
          const m = e.data;
          if (m.type === 'progress') setPhase({ at: 'running', progress: m.progress });
          else {
            setPhase({ at: 'done', report: m.report, design });
            w.terminate();
            if (worker.current === w) worker.current = null;
          }
        };
        w.onerror = () => {
          if (token !== run.current) return;
          w.terminate();
          worker.current = null;
          runHere(token, design);
        };
        const msg: CapacityToWorker = { type: 'start', id: token, design, slo };
        w.postMessage(msg);
        return;
      } catch {
        // No worker in this environment: fall through to the main thread.
      }
    }
    runHere(token, design);
  }, [topology, slo]);

  /** The same search on the page's own thread, in slices, where no worker runs. */
  const runHere = useCallback(
    (token: number, design: Topology) => {
      const job = capacityReport(design, slo);
      const tick = () => {
        if (token !== run.current) return;
        const until = performance.now() + SLICE_MS;
        let latest: ReportProgress | null = null;
        for (;;) {
          const step = job.next();
          if (step.done) {
            setPhase({ at: 'done', report: step.value, design });
            return;
          }
          latest = step.value;
          if (performance.now() >= until) break;
        }
        if (latest) setPhase({ at: 'running', progress: latest });
        setTimeout(tick, 0);
      };
      setTimeout(tick, 0);
    },
    [slo],
  );

  if (!mounted) return null;

  const empty = topology.nodes.length === 0;
  const zones = zonesOf(topology);
  const running = phase.at === 'running';

  return createPortal(
    <div
      className={`rv-root${closing ? ' is-closing' : ''}`}
      inert={closing || undefined}
    >
      <div className="rv-scrim" onClick={onClose} aria-hidden="true" />
      <div
        ref={cardRef}
        className="rv-card cp-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cp-title"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
            return;
          }
          trapTab(e, cardRef.current);
        }}
        onTransitionEnd={presenceEnd(closing, unmount)}
      >
        <div className="rv-head">
          <h2 id="cp-title" className="rv-title">
            How much can it bear
          </h2>
          <CloseButton onClick={onClose} />
        </div>

        <div className="rv-body">
          <p className="rv-lede">
            Plays this design at more and more load until it stops meeting the objective
            below, then does it again with each zone down. Every figure is read from a
            run of the simulator, so it is only as good as the model.
          </p>

          {empty ? (
            <p className="rv-empty">Add something to the canvas first.</p>
          ) : (
            <>
              <fieldset className="cp-slo" disabled={running}>
                <legend className="cp-legend">The objective</legend>
                <label className="cp-field">
                  <span>Slowest 1 in 100 within</span>
                  <input
                    className="cp-input num"
                    type="number"
                    min={1}
                    max={60000}
                    value={slo.p99Ms}
                    onChange={(e) =>
                      setSlo({ ...slo, p99Ms: clamp(Number(e.target.value), 1, 60000) })
                    }
                  />
                  <span>ms</span>
                </label>
                <label className="cp-field">
                  <span>No more than</span>
                  <input
                    className="cp-input num"
                    type="number"
                    min={0}
                    max={100}
                    step={0.5}
                    value={slo.errorPct}
                    onChange={(e) =>
                      setSlo({
                        ...slo,
                        errorPct: clamp(Number(e.target.value), 0, 100),
                      })
                    }
                  />
                  <span>% of requests failing</span>
                </label>
              </fieldset>

              {zones.length === 0 && (
                <p className="cp-note">
                  No zones are marked. Draw a section round the parts of each zone and
                  this also reports what is left when one goes down.
                </p>
              )}

              <div className="cp-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={start}
                  disabled={running}
                >
                  {phase.at === 'done' ? 'Work it out again' : 'Work it out'}
                </button>
                {running && (
                  <span className="cp-progress" role="status">
                    {phase.progress.step}
                  </span>
                )}
              </div>

              {phase.at === 'done' && (
                <Result
                  report={phase.report}
                  design={phase.design}
                  pinned={pinned}
                  onPin={setPinned}
                  onShow={(ids) => {
                    onShow(ids);
                    onClose();
                  }}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function clamp(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}

function Result({
  report,
  design,
  pinned,
  onPin,
  onShow,
}: {
  report: CapacityReport;
  design: Topology;
  pinned: Summary | null;
  onPin: (s: Summary | null) => void;
  onShow: (ids: readonly string[]) => void;
}) {
  const vendor = useVendor();
  const sizes = useSizes();
  const inputs = useCostState();
  const assume = inputs.assume;
  const priced = useMemo(
    () =>
      vendor
        ? priceDesign(
            design.nodes,
            vendor,
            (node) => sizes[sizeKey(vendor.id, node.id)] ?? null,
            report.servedAtOffered,
            {
              busy: report.busyAtOffered,
              assume,
              nodeAssume: inputs.nodes,
              internet: internetFacing(design.nodes, design.edges),
            },
          )
        : null,
    [design, vendor, sizes, report, inputs],
  );
  const summary = useMemo(() => {
    if (!priced || !vendor) return null;
    const at = (
      usage:
        { rates: Record<string, number>; busy: Record<string, number> } | undefined,
    ) =>
      usage
        ? priceDesign(
            design.nodes,
            vendor,
            (node) => sizes[sizeKey(vendor.id, node.id)] ?? null,
            usage.rates,
            {
              busy: usage.busy,
              assume,
              nodeAssume: inputs.nodes,
              internet: internetFacing(design.nodes, design.edges),
            },
          )
        : undefined;
    const weakest = weakestZone(report);
    return summarise(new Date().toLocaleTimeString(), report, priced, {
      healthy: at(report.healthy.usage),
      zone: at(weakest?.limit.usage),
    });
  }, [priced, report, design, vendor, sizes, assume, inputs]);

  const head = report.healthy;
  const headWhy = useMemo(() => explain(design, head), [design, head]);
  const zoneWhy = useMemo(
    () => new Map(report.zones.map((z) => [z.id, explain(design, z.limit)])),
    [design, report],
  );
  const room = headroom(head.rps, report.offeredRps);
  const survives = survivesZoneLoss(report);

  return (
    <section className="cp-result" aria-label="Result">
      <div className="cp-headline">
        <p className="cp-big num" role="status">
          {describeLimit(head)}
        </p>
        <p className="cp-sub">
          {head.status === 'none'
            ? 'Even a trickle misses the objective.'
            : room === null
              ? 'is the most it takes while meeting the objective.'
              : room >= 0
                ? `is the most it takes while meeting the objective. It is offered ${rps(report.offeredRps)}, so there is ${Math.round(room * 100)}% headroom.`
                : `is the most it takes while meeting the objective. It is offered ${rps(report.offeredRps)}, which is already too much.`}
        </p>
        {headWhy && (
          <p className="cp-why">
            At the load that missed: {headWhy.text}
            {headWhy.nodeId && (
              <>
                {' '}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onShow([headWhy.nodeId!])}
                >
                  Show on the canvas
                </button>
              </>
            )}
          </p>
        )}
      </div>

      {report.zones.length > 0 && (
        <div className="cp-block">
          <h3 className="rv-group-title">Losing a zone</h3>
          <p className="cp-sub">
            {survives
              ? 'It still carries what it is offered with any one zone down.'
              : 'It cannot carry what it is offered with some zone down.'}
          </p>
          <ul className="rv-list">
            {report.zones.map((z) => {
              const keeps =
                head.rps > 0 ? Math.round((z.limit.rps / head.rps) * 100) : null;
              const carries = z.limit.rps >= report.offeredRps;
              return (
                <li key={z.id} className="rv-item">
                  <div className="rv-item-head">
                    <span className={`rv-chip ${carries ? 'cp-ok' : 'rv-high'}`}>
                      {carries ? 'Carries today' : 'Falls short'}
                    </span>
                    <span className="rv-pillar">{z.label} down</span>
                  </div>
                  <p className="rv-item-title num">{describeLimit(z.limit)}</p>
                  <p className="rv-item-detail">
                    {keeps !== null && z.limit.status !== 'none'
                      ? `${keeps}% of the ${rps(head.rps)} it takes with every zone up. `
                      : ''}
                    {z.noticeMs === null
                      ? 'Something in front of the zone never notices it is gone: with no health check, requests keep going to it for good.'
                      : z.noticeMs > 0
                        ? `Until the balancers and switches notice, up to ${formatMs(z.noticeMs)}, requests to it fail.`
                        : 'Nothing in front of it has to notice.'}
                  </p>
                  {zoneWhy.get(z.id) && (
                    <p className="rv-item-detail">
                      At the load that missed: {zoneWhy.get(z.id)!.text}
                    </p>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onShow(z.nodeIds)}
                  >
                    Show the zone
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <CostBlock
        vendorChosen={vendor !== null}
        priced={priced}
        summary={summary}
        pinned={pinned}
        onPin={onPin}
        hasZones={report.zones.length > 0}
      />

      <p className="rv-foot">
        The figure for each load is a {report.slo.p99Ms}ms and {report.slo.errorPct}%
        objective played for a fixed stretch of simulated time at one seed, then the
        search narrows to within a few percent. {head.probes.length} runs for the first
        number.
      </p>
    </section>
  );
}

function CostBlock({
  vendorChosen,
  priced,
  summary,
  pinned,
  onPin,
  hasZones,
}: {
  vendorChosen: boolean;
  priced: ReturnType<typeof priceDesign> | null;
  summary: Summary | null;
  pinned: Summary | null;
  onPin: (s: Summary | null) => void;
  hasZones: boolean;
}) {
  if (!vendorChosen || !priced || !summary) {
    return (
      <div className="cp-block">
        <h3 className="rv-group-title">What it costs</h3>
        <p className="cp-sub">
          Pick a cloud and the design is priced at its published on-demand rates.
        </p>
        <div className="cp-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setPreference('vendor', 'aws')}
          >
            Price it on AWS
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setPreference('vendor', 'gcp')}
          >
            Google Cloud
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setPreference('vendor', 'azure')}
          >
            Azure
          </button>
        </div>
      </div>
    );
  }

  const { cost, estimated } = priced;
  return (
    <div className="cp-block">
      <h3 className="rv-group-title">What it costs</h3>
      <p className="cp-big num">
        {formatMoney(summary.perMonth)}
        <span className="cp-unit"> a month</span>
      </p>
      <dl className="cp-figures">
        <div>
          <dt>Per 1,000 rps it can take</dt>
          <dd className="num">
            {summary.perThousandRps === null
              ? 'none'
              : formatMoney(summary.perThousandRps)}
          </dd>
        </div>
        {hasZones && (
          <div>
            <dt>
              Per 1,000 rps it can still take with {summary.zoneLabel ?? 'a zone'} down
            </dt>
            <dd className="num">
              {summary.perThousandRpsSurviving === null
                ? 'it cannot'
                : formatMoney(summary.perThousandRpsSurviving)}
            </dd>
          </div>
        )}
      </dl>

      {estimated.length > 0 && (
        <p className="cp-note">
          Estimated, no size chosen:{' '}
          {estimated.map((e) => `${e.label} as ${e.size}`).join(', ')}. A part billed by
          running time starts at a small common size; any other is the smallest size
          with at least as many slots as the part is set to, one slot to a vCPU. Choose
          a size in the inspector to price what you mean.
        </p>
      )}
      {cost.unpriced.length > 0 && (
        <p className="cp-note">
          Not counted, nothing to price it by: {cost.unpriced.join(', ')}.
        </p>
      )}
      <p className="cp-note">
        {cost.meters.length > 0 ? COST_NOTE_WITH_METERS : COST_NOTE}
      </p>
      {cost.meters.length > 0 && (
        <p className="cp-note">
          The monthly figure is at the load offered now. The figures per 1,000 rps are
          the cost of running at the limit, with charges that follow the load (requests,
          running time, data) worked out at that load.
        </p>
      )}

      <div className="cp-actions">
        <button type="button" className="btn btn-sm" onClick={() => onPin(summary)}>
          {pinned ? 'Pin this instead' : 'Pin this to compare'}
        </button>
        {pinned && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => onPin(null)}
          >
            Clear the pin
          </button>
        )}
      </div>
      {pinned && <Compare then={pinned} now={summary} hasZones={hasZones} />}
    </div>
  );
}

function delta(now: number, then: number, money: boolean): string {
  const d = now - then;
  if (Math.abs(d) < 1e-9) return 'same';
  const sign = d > 0 ? '+' : '-';
  const mag = Math.abs(d);
  return `${sign}${money ? formatMoney(mag) : Math.round(mag).toLocaleString('en-US')}`;
}

function Compare({
  then,
  now,
  hasZones,
}: {
  then: Summary;
  now: Summary;
  hasZones: boolean;
}) {
  const rows: { name: string; a: string; b: string; d: string }[] = [
    {
      name: 'Cost a month',
      a: formatMoney(then.perMonth),
      b: formatMoney(now.perMonth),
      d: delta(now.perMonth, then.perMonth, true),
    },
    {
      name: 'Most it takes, rps',
      a: Math.round(then.limitRps).toLocaleString('en-US'),
      b: Math.round(now.limitRps).toLocaleString('en-US'),
      d: delta(now.limitRps, then.limitRps, false),
    },
  ];
  if (hasZones && then.zoneLimitRps !== null && now.zoneLimitRps !== null) {
    rows.push({
      name: 'Still takes with a zone down, rps',
      a: Math.round(then.zoneLimitRps).toLocaleString('en-US'),
      b: Math.round(now.zoneLimitRps).toLocaleString('en-US'),
      d: delta(now.zoneLimitRps, then.zoneLimitRps, false),
    });
  }
  return (
    <table className="cp-compare">
      <caption className="cp-sub">Pinned at {then.name}, against now</caption>
      <thead>
        <tr>
          <th scope="col">What</th>
          <th scope="col">Pinned</th>
          <th scope="col">Now</th>
          <th scope="col">Change</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name}>
            <th scope="row">{r.name}</th>
            <td className="num">{r.a}</td>
            <td className="num">{r.b}</td>
            <td className="num">{r.d}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
