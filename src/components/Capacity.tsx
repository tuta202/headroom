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
  SLOW_FACTOR,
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
  limitAfter,
  perExtraThousand,
  raiseFleet,
  type Raise,
  type RaiseResult,
} from '../learn/upgrade';
import { MODEL_LIMITS } from '../learn/modelLimits';
import { resultLine, scoreWeekly, weekId, weeklyFor } from '../learn/weekly';
import { designMarkdown } from '../learn/exportDesign';
import { designTerraform } from '../learn/exportTerraform';
import { defaultSizeFor } from '../content/vendors/lookup';
import { downloadText } from '../downloadText';
import {
  priceDesign,
  summarise,
  loadToCarry,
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

/** What happened when the part holding the design back was given more copies. */
type RaiseState =
  | { at: 'idle' }
  | { at: 'running'; nodeId: string }
  | { at: 'done'; raise: Raise; after: Limit };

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
  const [raiseState, setRaiseState] = useState<RaiseState>({ at: 'idle' });
  const raiseRun = useRef(0);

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
    if (!open) {
      run.current += 1;
      raiseRun.current += 1;
    }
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
    raiseRun.current += 1;
    setRaiseState({ at: 'idle' });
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
          else if (m.type === 'done') {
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

  /** Give a part more copies of itself and measure the limit again. */
  const tryRaise = useCallback(
    (design: Topology, nodeId: string) => {
      const raise = raiseFleet(design, nodeId);
      if (!raise) return;
      const token = ++raiseRun.current;
      setRaiseState({ at: 'running', nodeId });
      const finish = (after: Limit) => {
        if (token !== raiseRun.current) return;
        setRaiseState({ at: 'done', raise, after });
      };
      if (typeof Worker !== 'undefined') {
        try {
          worker.current?.terminate();
          const w = new Worker(new URL('../capacity.worker.ts', import.meta.url), {
            type: 'module',
          });
          worker.current = w;
          w.onmessage = (e: MessageEvent<CapacityFromWorker>) => {
            const m = e.data;
            if (m.type !== 'limit') return;
            w.terminate();
            if (worker.current === w) worker.current = null;
            finish(m.limit);
          };
          w.onerror = () => {
            w.terminate();
            worker.current = null;
            if (token === raiseRun.current) setRaiseState({ at: 'idle' });
          };
          const msg: CapacityToWorker = {
            type: 'limit',
            id: token,
            design: raise.design,
            slo,
          };
          w.postMessage(msg);
          return;
        } catch {
          // No worker in this environment: fall through to the main thread.
        }
      }
      const job = limitAfter(raise, slo);
      const tick = () => {
        if (token !== raiseRun.current) return;
        const until = performance.now() + SLICE_MS;
        for (;;) {
          const step = job.next();
          if (step.done) {
            finish(step.value);
            return;
          }
          if (performance.now() >= until) break;
        }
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
                  raiseState={raiseState}
                  onRaise={(nodeId) => tryRaise(phase.design, nodeId)}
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

const labelOfNode = (design: Topology, id: string): string =>
  design.nodes.find((n) => n.id === id)?.label ?? id;

/** What a measured change bought, in a sentence the reader can check against the numbers. */
function raiseText(r: RaiseResult): string {
  const was = describeLimit(r.before).toLowerCase();
  const now = describeLimit(r.after).toLowerCase();
  const money =
    r.extraPerMonth === null
      ? ''
      : ` It adds ${formatMoney(Math.max(0, r.extraPerMonth))} a month at the load offered now`;
  const each = perExtraThousand(r);
  const per =
    each === null || r.after.status === 'beyond'
      ? money
        ? '.'
        : ''
      : `, ${formatMoney(each)} for each extra 1,000 rps.`;
  const gain =
    r.after.rps > r.before.rps
      ? `${r.label}, ${r.what}: it takes ${now} where it took ${was}.`
      : `${r.label}, ${r.what}: it still takes ${now}, so more of it does not help; something else is the limit.`;
  const next = r.next ? ` After that: ${r.next}` : '';
  return `${gain}${money}${per}${next}`;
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
  raiseState,
  onRaise,
  onShow,
}: {
  report: CapacityReport;
  design: Topology;
  pinned: Summary | null;
  onPin: (s: Summary | null) => void;
  raiseState: RaiseState;
  onRaise: (nodeId: string) => void;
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
  // What a month costs when the offered load follows its pattern: the same
  // design, priced at the average of the cycle rather than at the baseline.
  const meanPriced = useMemo(() => {
    const shape = report.shape;
    if (!vendor || !shape?.varies || !(shape.baselineRps > 0)) return null;
    const k = shape.meanRps / shape.baselineRps;
    const scale = (m: Record<string, number> | undefined) =>
      m
        ? Object.fromEntries(Object.entries(m).map(([id, v]) => [id, v * k]))
        : undefined;
    return priceDesign(
      design.nodes,
      vendor,
      (node) => sizes[sizeKey(vendor.id, node.id)] ?? null,
      scale(report.servedAtOffered) ?? {},
      {
        busy: scale(report.busyAtOffered),
        assume,
        nodeAssume: inputs.nodes,
        internet: internetFacing(design.nodes, design.edges),
      },
    );
  }, [design, vendor, sizes, report, inputs]);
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

  // The week's brief prices every design at the same request size, so the
  // budget is held to the same bar whatever the reader's own assumptions say.
  const week = useMemo(() => weeklyFor(weekId(new Date())), []);
  const weeklySummary = useMemo(() => {
    if (!vendor) return null;
    const asked = { ...assume, payloadKb: week.payloadKb };
    // a request size set for one part would beat the week's: the brief fixes it for all
    const nodeAssume = Object.fromEntries(
      Object.entries(inputs.nodes).map(([id, a]) => {
        const { payloadKb: ignored, ...rest } = a ?? {};
        void ignored;
        return [id, rest];
      }),
    );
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
              assume: asked,
              nodeAssume,
              internet: internetFacing(design.nodes, design.edges),
            },
          )
        : undefined;
    const base = priceDesign(
      design.nodes,
      vendor,
      (node) => sizes[sizeKey(vendor.id, node.id)] ?? null,
      report.servedAtOffered,
      {
        busy: report.busyAtOffered,
        assume: asked,
        nodeAssume,
        internet: internetFacing(design.nodes, design.edges),
      },
    );
    return summarise('week', report, base, { healthy: at(report.healthy.usage) });
  }, [design, vendor, sizes, report, inputs, week]);
  const score = useMemo(
    () => scoreWeekly(week, report, weeklySummary),
    [week, report, weeklySummary],
  );

  const terraform = useMemo(() => {
    if (vendor?.id !== 'aws') return null;
    const named = new Map(priced?.cost.nodes.map((n) => [n.nodeId, n.sizeName]));
    return designTerraform({
      topology: design,
      assumptions: assume,
      sizeOf: (node) =>
        sizes[sizeKey(vendor.id, node.id)] ??
        named.get(node.id) ??
        defaultSizeFor(node.kind, vendor)?.name ??
        null,
    });
  }, [design, vendor, priced, sizes, assume]);
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (what: string, text: string) => {
    if (!navigator.clipboard) {
      setCopied('unavailable');
      return;
    }
    void navigator.clipboard.writeText(text).then(
      () => {
        setCopied(what);
        setTimeout(() => setCopied((c) => (c === what ? null : c)), 2000);
      },
      () => undefined,
    );
  };

  const head = report.healthy;
  const headWhy = useMemo(() => explain(design, head), [design, head]);
  const zoneWhy = useMemo(
    () =>
      new Map(
        [...report.zones, ...(report.regions ?? [])].map((z) => [
          z.id,
          explain(design, z.limit),
        ]),
      ),
    [design, report],
  );
  const room = headroom(head.rps, report.offeredRps);
  const survives = survivesZoneLoss(report);

  // What gave out first in each case, for the document.
  const holdsBack = useMemo(() => {
    const out: { label: string; text: string }[] = [];
    if (headWhy) out.push({ label: 'Everything up', text: headWhy.text });
    for (const z of report.zones) {
      const w = zoneWhy.get(z.id);
      if (w) out.push({ label: `${z.label} down`, text: w.text });
    }
    for (const r of report.regions ?? []) {
      const w = zoneWhy.get(r.id);
      if (w) out.push({ label: `${r.label} (lost)`, text: w.text });
    }
    return out;
  }, [headWhy, zoneWhy, report]);

  // What giving the part that held it back more copies of itself bought,
  // measured, with what that adds to a month at the load offered now.
  const raiseResult = useMemo<RaiseResult | null>(() => {
    if (raiseState.at !== 'done') return null;
    const { raise, after } = raiseState;
    let extra: number | null = null;
    if (vendor && priced) {
      const more = priceDesign(
        raise.design.nodes,
        vendor,
        (node) => sizes[sizeKey(vendor.id, node.id)] ?? null,
        report.servedAtOffered,
        {
          busy: report.busyAtOffered,
          assume,
          nodeAssume: inputs.nodes,
          internet: internetFacing(raise.design.nodes, raise.design.edges),
        },
      );
      extra = more.cost.perMonth - priced.cost.perMonth;
    }
    const next = explain(raise.design, after);
    return {
      nodeId: raise.nodeId,
      label: raise.label,
      what: raise.what,
      before: report.healthy,
      after,
      extraPerMonth: extra,
      next: next?.text ?? null,
      nextNodeId: next?.nodeId ?? null,
    };
  }, [raiseState, vendor, priced, sizes, report, assume, inputs]);
  const canRaise = headWhy?.nodeId ? raiseFleet(design, headWhy.nodeId) : null;

  // The design written down, for a design document or a review.
  const today = new Date().toISOString().slice(0, 10);
  const markdown = useMemo(
    () =>
      designMarkdown({
        topology: design,
        vendor,
        report,
        cost: priced?.cost ?? null,
        summary,
        estimated: priced?.estimated ?? [],
        assumptions: assume,
        generatedOn: today,
        holdsBack,
        raise: raiseResult,
      }),
    [design, vendor, report, priced, summary, assume, today, holdsBack, raiseResult],
  );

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
        {report.shape?.varies && (
          <p className="cp-sub">
            Its pattern takes the offered load from {rps(report.shape.baselineRps)} to{' '}
            {rps(report.shape.peakRps)} at the peak, {rps(report.shape.meanRps)} on
            average over a cycle.{' '}
            {head.status === 'none'
              ? ''
              : head.rps >= report.shape.peakRps
                ? 'It carries the peak.'
                : `It cannot carry the peak: the most it takes is ${Math.round((head.rps / report.shape.peakRps) * 100)}% of it.`}
            {meanPriced && priced
              ? ` A month at the average costs ${formatMoney(meanPriced.cost.perMonth)}, against ${formatMoney(priced.cost.perMonth)} at the baseline.`
              : ''}
          </p>
        )}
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

      {headWhy?.nodeId && (
        <div className="cp-block">
          <h3 className="rv-group-title">What more of it buys</h3>
          {!canRaise ? (
            <p className="cp-sub">
              {labelOfNode(design, headWhy.nodeId)} has no count of copies to raise
              here, so the change is in how it is set up, not in how many of it there
              are.
            </p>
          ) : raiseState.at === 'idle' ? (
            <>
              <p className="cp-sub">
                Give {canRaise.label} more of itself ({canRaise.what}), play the design
                again, and see what that buys and what it adds to a month.
              </p>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onRaise(headWhy.nodeId!)}
              >
                Try it: {canRaise.what}
              </button>
            </>
          ) : raiseState.at === 'running' ? (
            <p className="cp-progress" role="status">
              Playing the design with more of {canRaise.label}…
            </p>
          ) : (
            raiseResult && (
              <p className="cp-sub" role="status">
                {raiseText(raiseResult)}
                {raiseResult.nextNodeId && (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => onShow([raiseResult.nextNodeId!])}
                    >
                      Show what is next
                    </button>
                  </>
                )}
              </p>
            )
          )}
        </div>
      )}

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
              const carries = z.limit.rps >= loadToCarry(report);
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

      {report.regions && report.regions.length > 0 && (
        <div className="cp-block">
          <h3 className="rv-group-title">Losing a region</h3>
          <p className="cp-sub">
            The whole region goes, with every zone and part inside it. Where a switch or
            a balancer sends traffic to the other region, the time it takes to notice is
            the time requests fail.
          </p>
          <ul className="rv-list">
            {report.regions.map((z) => {
              const keeps =
                head.rps > 0 ? Math.round((z.limit.rps / head.rps) * 100) : null;
              const carries = z.limit.rps >= loadToCarry(report);
              return (
                <li key={z.id} className="rv-item">
                  <div className="rv-item-head">
                    <span className={`rv-chip ${carries ? 'cp-ok' : 'rv-high'}`}>
                      {carries ? 'Carries today' : 'Falls short'}
                    </span>
                    <span className="rv-pillar">{z.label} lost</span>
                  </div>
                  <p className="rv-item-title num">{describeLimit(z.limit)}</p>
                  <p className="rv-item-detail">
                    {keeps !== null && z.limit.status !== 'none'
                      ? `${keeps}% of the ${rps(head.rps)} it takes with every region up. `
                      : ''}
                    {z.noticeMs === null
                      ? 'Something in front of the region never notices it is gone, so requests keep going to it for good.'
                      : z.noticeMs > 0
                        ? `Until the switch notices, up to ${formatMs(z.noticeMs)}, requests to it fail.`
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
                    Show the region
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {report.slow && report.slow.length > 0 && (
        <div className="cp-block">
          <h3 className="rv-group-title">When a dependency gets slow</h3>
          <p className="cp-sub">
            Not down, only {report.slow[0]!.factor}x slower, which is how most outages
            start. The part is slowed from the first moment and the search runs again.
          </p>
          <ul className="rv-list">
            {report.slow.map((c) => {
              const keeps =
                head.rps > 0 ? Math.round((c.limit.rps / head.rps) * 100) : null;
              const carries = c.limit.rps >= loadToCarry(report);
              return (
                <li key={c.kind} className="rv-item">
                  <div className="rv-item-head">
                    <span className={`rv-chip ${carries ? 'cp-ok' : 'rv-high'}`}>
                      {carries ? 'Carries today' : 'Falls short'}
                    </span>
                    <span className="rv-pillar">
                      {c.label} {c.factor}x slower
                    </span>
                  </div>
                  <p className="rv-item-title num">{describeLimit(c.limit)}</p>
                  <p className="rv-item-detail">
                    {keeps !== null && c.limit.status !== 'none'
                      ? `${keeps}% of the ${rps(head.rps)} it takes with everything at its normal speed.`
                      : 'Even a trickle misses the objective.'}
                  </p>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onShow(c.nodeIds)}
                  >
                    Show it
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {report.flaky && report.flaky.length > 0 && (
        <div className="cp-block">
          <h3 className="rv-group-title">When a link between tiers comes and goes</h3>
          <p className="cp-sub">
            The link is down for {formatMs(report.flaky[0]!.downMs)} out of every{' '}
            {formatMs(report.flaky[0]!.everyMs)}, the way a flapping route or a
            restarting proxy behaves. Played at the load offered now (
            {rps(report.flaky[0]!.atRps)}): a request that needs the link while it is
            down fails unless something retries it or goes another way.
          </p>
          <ul className="rv-list">
            {report.flaky.map((c) => (
              <li key={c.edgeIds.join(',')} className="rv-item">
                <div className="rv-item-head">
                  <span className={`rv-chip ${c.passed ? 'cp-ok' : 'rv-high'}`}>
                    {c.passed ? 'Absorbs it' : 'Fails requests'}
                  </span>
                  <span className="rv-pillar">{c.label}</span>
                </div>
                <p className="rv-item-title num">
                  {c.errorPct === null
                    ? 'Nothing settled'
                    : `${c.errorPct < 10 ? c.errorPct.toFixed(1) : Math.round(c.errorPct)}% of requests fail`}
                  {c.p99Ms !== null ? `, slowest 1 in 100 in ${formatMs(c.p99Ms)}` : ''}
                </p>
                <p className="rv-item-detail">
                  {c.steady && c.steady.errorPct !== null
                    ? `With every link working: ${c.steady.errorPct < 10 ? c.steady.errorPct.toFixed(1) : Math.round(c.steady.errorPct)}% fail. `
                    : ''}
                  The objective allows {report.slo.errorPct}% failing and{' '}
                  {report.slo.p99Ms}ms for the slowest 1 in 100.
                </p>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onShow(c.nodeIds)}
                >
                  Show it
                </button>
              </li>
            ))}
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

      <div className="cp-block cp-week">
        <h3 className="rv-group-title">
          This week: {week.title} <span className="cp-sub">({week.id})</span>
        </h3>
        <p className="cp-sub">
          {week.story} Carry {rps(week.loadRps)}
          {week.requireZone ? ', with any one zone down' : ''}
          {week.requireSlow ? `, and with a dependency ${SLOW_FACTOR}x slower` : ''},
          for under ${week.maxPerThousandRps.toLocaleString('en-US')} a month for each
          1,000 rps, priced at {week.payloadKb} KB a request. The same brief for
          everyone this week.
        </p>
        <p className="cp-big num" role="status">
          {score.points} / {score.max} <span className="cp-sub">{score.grade}</span>
        </p>
        <ul className="rv-list">
          {score.lines.map((l) => (
            <li key={l.key} className="rv-item">
              <div className="rv-item-head">
                <span className={`rv-chip ${l.earned === l.max ? 'cp-ok' : 'rv-high'}`}>
                  {l.earned} / {l.max}
                </span>
                <span className="rv-pillar">{l.label}</span>
              </div>
              <p className="rv-item-detail">{l.detail}</p>
            </li>
          ))}
        </ul>
        {score.skipped.map((t) => (
          <p key={t} className="cp-sub">
            {t}
          </p>
        ))}
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => void navigator.clipboard?.writeText(resultLine(week, score))}
        >
          Copy the result
        </button>
      </div>

      <div className="cp-block cp-export">
        <h3 className="rv-group-title">Take it with you</h3>
        <p className="cp-sub">
          The design, how much it bears in each case, and what it costs, as Markdown to
          paste into a design document.
          {terraform !== null
            ? ' For AWS there is also a Terraform sketch: one resource a part, sized as priced. It is a starting point, not a module you can apply.'
            : ''}
        </p>
        <div className="cp-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => copy('markdown', markdown)}
          >
            {copied === 'markdown'
              ? 'Copied'
              : copied === 'unavailable'
                ? 'Copying is not available here: use Download'
                : 'Copy as Markdown'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => downloadText('design.md', markdown, 'text/markdown')}
          >
            Download .md
          </button>
          {terraform !== null && (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => copy('terraform', terraform)}
              >
                {copied === 'terraform' ? 'Copied' : 'Copy Terraform'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => downloadText('design.tf', terraform, 'text/plain')}
              >
                Download .tf
              </button>
            </>
          )}
        </div>
      </div>

      <details className="cp-limits">
        <summary>What this model does not do</summary>
        <dl>
          {MODEL_LIMITS.map((l) => (
            <div key={l.title}>
              <dt>{l.title}</dt>
              <dd>{l.text}</dd>
            </div>
          ))}
        </dl>
      </details>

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
