import { nodesInSection, sectionsOf } from '../components/zones';
import {
  COST_NOTE_WITH_METERS,
  fleetSize,
  formatMoney,
  type DesignCost,
} from '../content/vendors/cost';
import type { Assumptions } from '../content/vendors/assumptions';
import type { Vendor } from '../content/vendors/types';
import type { SimEdge, SimNode, Topology } from '../sim/types';
import { shapeOf, type CapacityReport, type Limit } from './capacity';
import type { Summary } from './capacityCost';
import { perExtraThousand, type RaiseResult } from './upgrade';
import { MODEL_LIMITS } from './modelLimits';

/* ==========================================================================
   A design, written down for people who were not there when it was drawn.

   The simulator answers "how much can this bear", and the answer is worth
   keeping next to the design it is about: in a design document, a ticket or
   a review. This turns a design and, when one has been worked out, its
   capacity report and cost into Markdown that can be pasted as it is.

   Everything in it is read from what the app already holds. Nothing is
   estimated here, and every figure that came from a stated assumption is
   marked as one.
   ========================================================================== */

export interface ExportInput {
  topology: Topology;
  /** The cloud the parts are named for, or null for the plain names. */
  vendor: Vendor | null;
  /** A capacity report for this design, if one has been worked out. */
  report: CapacityReport | null;
  /** The design priced at the load it is offered now. */
  cost: DesignCost | null;
  /** The figures a design is compared on. */
  summary: Summary | null;
  /** Parts priced at a size nobody chose, with the size used. */
  estimated: readonly { label: string; size: string }[];
  /** What the cost was told that the simulator does not know. */
  assumptions: Readonly<Assumptions>;
  /** ISO date the document is made on, passed in so the text stays a function of its inputs. */
  generatedOn: string;
  /** What gave out first in each case, as the dialog words it. */
  holdsBack?: readonly { label: string; text: string }[];
  /** What giving that part more copies of itself bought, if it was tried. */
  raise?: RaiseResult | null;
  /** A name for the design, if it has one. */
  title?: string;
}

/** Table cells may not hold a pipe or a line break. */
const cell = (text: string | number): string =>
  String(text)
    .replace(/\|/g, '\\|')
    .replace(/\s*\n\s*/g, ' ');

/** One line of text: a name from a design may hold a line break, which would end a bullet or a heading. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

const plural = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;

const rps = (n: number): string => `${Math.round(n).toLocaleString('en-US')} rps`;

function table(
  head: readonly string[],
  rows: readonly (readonly (string | number)[])[],
): string {
  const line = (cells: readonly (string | number)[]) =>
    `| ${cells.map(cell).join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n');
}

/** What a limit says in one cell. */
function limitText(limit: Limit): string {
  if (limit.status === 'none') return 'no load is safe';
  if (limit.status === 'beyond') return `more than ${rps(limit.rps)}`;
  return rps(limit.rps);
}

/** The zones and regions a part sits in, by name. */
function placeOf(topology: Topology, node: SimNode): string {
  return sectionsOf(topology)
    .filter((s) => nodesInSection([node], s).length > 0)
    .map((s) => s.label || 'unnamed')
    .join(', ');
}

/** The slots and time a part is set to, in the words a reader of the design wants. */
function settingsOf(node: SimNode): string {
  const c = node.config;
  if (node.kind === 'client') {
    return `${rps(c.rps ?? 0)}${c.traffic && c.traffic !== 'steady' ? `, ${c.traffic}` : ''}`;
  }
  const bits: string[] = [];
  if (Number.isFinite(c.capacity)) bits.push(plural(c.capacity, 'slot'));
  if (Number.isFinite(c.serviceMs)) bits.push(`${c.serviceMs} ms`);
  const fleet = fleetSize(node.kind, c);
  if (fleet > 1) bits.push(`x ${fleet}`);
  return bits.join(', ');
}

function connection(topology: Topology, e: SimEdge): string {
  const name = (id: string) => topology.nodes.find((n) => n.id === id)?.label ?? id;
  const notes: string[] = [];
  if (e.weight !== 1) notes.push(`weight ${e.weight}`);
  if (e.latencyMs) notes.push(`${e.latencyMs} ms link`);
  if (e.lossRate) notes.push(`${Math.round(e.lossRate * 1000) / 10}% loss`);
  if (e.control) notes.push('control');
  return oneLine(
    `${name(e.from)} to ${name(e.to)}${notes.length ? ` (${notes.join(', ')})` : ''}`,
  );
}

/** The design as Markdown. */
export function designMarkdown(input: ExportInput): string {
  const { topology: t, vendor, report, cost, summary } = input;
  const out: string[] = [];
  const title = oneLine(input.title ?? '') || 'System design';
  out.push(`# ${title}`, '');
  out.push(
    `Made with Headroom on ${input.generatedOn}. Every figure below was read from a run of a simulator, which is only as good as its model; the last section says where the model stops.`,
    '',
  );

  /* ---- the design ---- */
  out.push('## The design', '');
  const product = (n: SimNode): string => vendor?.kinds[n.kind]?.product ?? '';
  const sizeFor = (n: SimNode): string =>
    cost?.nodes.find((c) => c.nodeId === n.id)?.sizeName ?? '';
  const placed = t.nodes.some((n) => placeOf(t, n) !== '');
  const head = [
    'Part',
    'Kind',
    ...(vendor ? [vendor.label] : []),
    'Set to',
    ...(cost ? ['Priced as'] : []),
    ...(placed ? ['In'] : []),
  ];
  out.push(
    table(
      head,
      t.nodes.map((n) => [
        n.label,
        n.kind,
        ...(vendor ? [product(n)] : []),
        settingsOf(n),
        ...(cost ? [sizeFor(n)] : []),
        ...(placed ? [placeOf(t, n)] : []),
      ]),
    ),
    '',
  );
  if (t.edges.length > 0) {
    out.push('Connections:', '', ...t.edges.map((e) => `- ${connection(t, e)}`), '');
  }
  if (input.estimated.length > 0) {
    out.push(
      `Priced at a size nobody chose, taking the smallest with enough slots: ${input.estimated.map((e) => oneLine(`${e.label} as ${e.size}`)).join('; ')}.`,
      '',
    );
  }

  /* ---- capacity ---- */
  if (report) {
    out.push('## How much it can bear', '');
    out.push(
      `Objective: the slowest 1 in 100 requests within ${report.slo.p99Ms} ms, and no more than ${report.slo.errorPct}% failing. Each figure is the highest steady load that meets it, found by playing the design at rising load (seed 1), within a few percent.`,
      '',
    );
    const rows: (string | number)[][] = [];
    // A pattern that peaks is held to its peak, as the dialog does.
    const offered = report.shape?.varies ? report.shape.peakRps : report.offeredRps;
    const row = (name: string, limit: Limit, extra = ''): (string | number)[] => {
      const share =
        report.healthy.rps > 0 && limit.status !== 'none'
          ? `${Math.round((limit.rps / report.healthy.rps) * 100)}%`
          : '0%';
      return [
        name,
        limitText(limit),
        share,
        limit.rps >= offered ? 'yes' : 'no',
        extra,
      ];
    };
    rows.push(row('Everything up', report.healthy));
    for (const z of report.zones)
      rows.push(row(`${z.label} down`, z.limit, noticeText(z.noticeMs)));
    for (const r of report.regions ?? [])
      rows.push(row(`${r.label} (lost)`, r.limit, noticeText(r.noticeMs)));
    for (const s of report.slow ?? [])
      rows.push(row(`${s.label} ${s.factor}x slower`, s.limit));
    out.push(
      table(
        [
          'Case',
          'Most it takes',
          'Of normal',
          `Carries ${rps(offered)}${report.shape?.varies ? ' (its peak)' : ''}`,
          'Notes',
        ],
        rows,
      ),
      '',
    );
    const flaky = report.flaky ?? [];
    if (flaky.length > 0) {
      out.push(
        `A link between tiers down ${flaky[0]!.downMs / 1000} s in every ${flaky[0]!.everyMs / 1000} s, played at ${rps(flaky[0]!.atRps)}:`,
        '',
        table(
          ['Link', 'Failing', 'Slowest 1 in 100', 'Meets the objective'],
          flaky.map((f) => [
            f.label,
            f.errorPct === null ? 'n/a' : `${f.errorPct.toFixed(1)}%`,
            f.p99Ms === null ? 'n/a' : `${Math.round(f.p99Ms)} ms`,
            f.passed ? 'yes' : 'no',
          ]),
        ),
        '',
      );
    }
    const shape = report.shape ?? shapeOf(t);
    if (shape.varies) {
      out.push(
        `Its traffic follows a pattern: ${rps(shape.baselineRps)} at the baseline, ${rps(shape.peakRps)} at the peak and ${rps(shape.meanRps)} on average over a cycle. The limit above is for steady load; it ${report.healthy.rps >= shape.peakRps ? 'reaches' : 'does not reach'} the peak.`,
        '',
      );
    }
  }

  /* ---- what gives out first ---- */
  const holds = input.holdsBack ?? [];
  if (report && holds.length > 0) {
    out.push('## What gives out first', '');
    out.push(
      'Read from the system at the lowest load that missed the objective, by the same rules as the canvas\'s "Find the problem". A fault the search injected is set aside, so what is named is what gave out among the parts that were left.',
      '',
    );
    for (const h of holds) out.push(`- **${oneLine(h.label)}**: ${oneLine(h.text)}`);
    out.push('');
    const r = input.raise;
    if (r) {
      out.push(`### What more of ${oneLine(r.label)} buys`, '');
      const was = limitText(r.before);
      const now = limitText(r.after);
      out.push(
        `Played again with ${oneLine(r.label)} at ${r.what} (same objective, seed 1): the most it takes goes from ${was} to ${now}.`,
      );
      if (r.after.rps <= r.before.rps)
        out.push(
          '',
          'More of it did not raise the limit, so something other than its count is what holds the design back.',
        );
      if (r.extraPerMonth !== null) {
        const each = perExtraThousand(r);
        out.push(
          '',
          `It adds ${formatMoney(Math.max(0, r.extraPerMonth))} a month at the load offered now${
            each !== null && r.after.status !== 'beyond'
              ? `, ${formatMoney(each)} for each extra 1,000 rps it can take`
              : ''
          }${vendor ? ` (${vendor.label} on-demand list prices)` : ''}.`,
        );
      }
      if (r.next) out.push('', `After that, ${oneLine(r.next)}`);
      out.push('');
    } else {
      out.push(
        'Not tried: whether more of the part that gave out first would raise the limit is only known once the app has played the design with more of it.',
        '',
      );
    }
  }

  /* ---- cost ---- */
  if (cost && vendor) {
    out.push(`## What it costs on ${vendor.label}`, '');
    const lines: (string | number)[][] = [
      ...cost.nodes.map((n) => [
        n.label,
        `${n.sizeName}${n.fleet > 1 ? ` x ${n.fleet}` : ''}`,
        formatMoney(n.perMonth),
        '',
      ]),
      ...cost.meters.map((m) => [
        `${m.label}: ${m.charge}`,
        m.detail,
        `${m.assumed ? '~' : ''}${formatMoney(m.perMonth)}`,
        m.assumed ? 'rests on an assumption' : '',
      ]),
      ...cost.requests.map((r) => [
        `${r.label}: requests`,
        `${rps(r.perSecond)} (${r.unit})`,
        formatMoney(r.perMonth),
        '',
      ]),
    ];
    out.push(
      `At the load it is offered now (${rps(report?.offeredRps ?? 0)}), on-demand list prices, a month of 730 hours: **${formatMoney(cost.perMonth)} a month**.`,
      '',
      table(['Line', 'Quantity', 'A month', 'Note'], lines),
      '',
    );
    if (summary) {
      const per = (n: number | null) => (n === null ? 'n/a' : formatMoney(n));
      out.push(
        `- For each 1,000 rps it can take: ${per(summary.perThousandRps)} a month.`,
        ...(summary.zoneLimitRps !== null
          ? [
              `- For each 1,000 rps it can still take with ${summary.zoneLabel ?? 'its weakest zone'} gone: ${per(summary.perThousandRpsSurviving)} a month.`,
            ]
          : []),
        '',
      );
    }
    if (cost.unpriced.length > 0) {
      out.push(
        `Not in the total, because nothing prices them: ${cost.unpriced.map(oneLine).join(', ')}.`,
        '',
      );
    }
    if (cost.notCounted.length > 0) {
      out.push(
        `Billed per request, but the simulator cannot count the unit: ${cost.notCounted.map((n) => oneLine(n.label)).join(', ')}.`,
        '',
      );
    }
    const a = input.assumptions;
    out.push(
      `Assumed, not simulated: a request carries ${a.payloadKb} KB, each store holds ${a.storedGb} GB, ${Math.round(a.readShare * 100)}% of requests to a store are reads, and a transcoding job is ${a.jobMinutes} minutes. Lines marked ~ depend on them.`,
      '',
      COST_NOTE_WITH_METERS,
      '',
    );
  }

  /* ---- limits ---- */
  out.push('## Where the model stops', '');
  for (const l of MODEL_LIMITS) out.push(`- **${l.title}.** ${l.text}`);
  out.push('');
  return out.join('\n');
}

function noticeText(ms: number | null): string {
  if (ms === null) return 'something in front never notices it is gone';
  if (ms <= 0) return '';
  return `requests to it fail for up to ${ms / 1000} s until noticed`;
}
