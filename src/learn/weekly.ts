import { weakestZone, type CapacityReport } from './capacity';
import type { Summary } from './capacityCost';

/* ==========================================================================
   The challenge of the week, and how a design is scored against it.

   Everyone gets the same brief in the same week, with no server: the brief is
   worked out from the week's own name, so two people on two machines agree on
   it without asking anybody. The score is worked out from a capacity report,
   which is measured from the simulation, so the same design on the same seed
   scores the same anywhere. There is no leaderboard: a result is a line of
   text a person can paste next to someone else's.

   The path from "it works" to "it works when something goes wrong" is the
   same ladder every week: carry the load, keep carrying it with a zone gone,
   keep carrying it with a dependency slow, and do it within a budget.
   ========================================================================== */

export interface WeeklySpec {
  /** ISO week, e.g. `2026-W51`. */
  id: string;
  title: string;
  story: string;
  /** What the design must carry, in requests a second. */
  loadRps: number;
  /** Must it still carry it with any one zone down? */
  requireZone: boolean;
  /** Must it still carry it with a dependency three times slower? */
  requireSlow: boolean;
  /** The size of a request the design is priced at, in KB. */
  payloadKb: number;
  /** Most it may cost a month for each 1,000 rps it can take, in dollars. */
  maxPerThousandRps: number;
}

/** The ISO 8601 week a date falls in, in UTC: `2026-W51`. */
export function weekId(date: Date): string {
  const d = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const day = d.getUTCDay() || 7;
  // The Thursday of this week decides which year the week belongs to.
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/**
 * A 32-bit hash of a string, the same everywhere: FNV-1a, then the murmur3
 * finaliser so that names a week apart, which differ in a character or two,
 * land far apart.
 */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** One draw for one field of a week's brief, independent of the others. */
const draw = (id: string, field: string, n: number): number =>
  hash(`headroom-weekly:${id}:${field}`) % n;

const STORIES: readonly { title: string; story: string }[] = [
  {
    title: 'A flash sale',
    story:
      'A shop announces a sale for noon. Everyone arrives at once, and a lost zone at noon is a lost day.',
  },
  {
    title: 'A launch day',
    story:
      'A product you built goes live. The first hour is the only one that matters.',
  },
  {
    title: 'The ticket queue',
    story: 'Tickets for a concert open at ten. Fans refresh until they get through.',
  },
  {
    title: 'The news breaks',
    story: 'A story takes off and your site is the one people are linking to.',
  },
  {
    title: 'Payday',
    story: 'Salaries land and every banking app in the country opens at once.',
  },
];
const LOADS: readonly number[] = [300, 500, 800, 1200, 2000];
/**
 * Dollars a month for each 1,000 rps. Chosen from what the three AWS examples
 * come to at the request size below ($2,200 to $7,100), so that some weeks a
 * lean design clears it and some weeks only a frugal one does.
 */
const BUDGETS: readonly number[] = [3_000, 5_000, 8_000, 12_000];
/** Every week is an API: a request of this many KB, so cost does not hide behind the size. */
export const WEEKLY_PAYLOAD_KB = 5;

/** The brief for a week. The same id always gives the same brief. */
export function weeklyFor(id: string): WeeklySpec {
  const story = STORIES[draw(id, 'story', STORIES.length)]!;
  return {
    id,
    title: story.title,
    story: story.story,
    loadRps: LOADS[draw(id, 'load', LOADS.length)]!,
    requireZone: true,
    requireSlow: draw(id, 'slow', 2) === 0,
    payloadKb: WEEKLY_PAYLOAD_KB,
    maxPerThousandRps: BUDGETS[draw(id, 'budget', BUDGETS.length)]!,
  };
}

/** What one rung of the ladder came to. */
export interface ScoreLine {
  key: 'load' | 'zone' | 'slow' | 'budget';
  label: string;
  earned: number;
  max: number;
  detail: string;
}

export interface Score {
  points: number;
  max: number;
  lines: ScoreLine[];
  /** Rungs the brief asks for that this design cannot be held to, and why. */
  skipped: string[];
  grade: 'Gold' | 'Silver' | 'Bronze' | 'Not yet';
}

const POINTS = { load: 40, zone: 30, slow: 15, budget: 15 } as const;

const rps = (n: number) => `${Math.round(n).toLocaleString('en-US')} rps`;

/** Part of the points for coming part of the way, never more than the whole. */
function share(have: number, want: number, points: number): number {
  if (!(want > 0)) return 0;
  return Math.max(0, Math.min(points, Math.floor((points * have) / want)));
}

/**
 * Score a capacity report against a brief. `summary` is the cost side of the
 * same report, absent when no cloud is chosen (the budget then scores nothing,
 * and says so, since there is no price to hold to it).
 */
export function scoreWeekly(
  spec: WeeklySpec,
  report: CapacityReport,
  summary: Summary | null,
): Score {
  const lines: ScoreLine[] = [];
  const skipped: string[] = [];
  const carry = report.healthy.status === 'none' ? 0 : report.healthy.rps;

  lines.push({
    key: 'load',
    label: `Carry ${rps(spec.loadRps)}`,
    earned: share(carry, spec.loadRps, POINTS.load),
    max: POINTS.load,
    detail:
      report.healthy.status === 'none'
        ? 'Even a trickle misses the objective.'
        : `It takes ${rps(carry)}.`,
  });

  if (spec.requireZone) {
    const weakest = weakestZone(report);
    lines.push(
      weakest
        ? {
            key: 'zone',
            label: 'Still carry it with any one zone down',
            earned: share(weakest.limit.rps, spec.loadRps, POINTS.zone),
            max: POINTS.zone,
            detail: `With ${weakest.label} down it takes ${rps(weakest.limit.rps)}.`,
          }
        : {
            key: 'zone',
            label: 'Still carry it with any one zone down',
            earned: 0,
            max: POINTS.zone,
            detail: 'No zones are marked. Draw a section round the parts of each zone.',
          },
    );
  }

  if (spec.requireSlow) {
    const cases = report.slow ?? [];
    if (cases.length === 0) {
      // Nothing to slow is not a failing: the rung is left out, not lost.
      skipped.push(
        'A dependency slow: this design has no database, cache or store at the end of a path to slow, so that rung is left out.',
      );
    } else {
      const worst = cases.reduce((a, b) => (b.limit.rps < a.limit.rps ? b : a));
      lines.push({
        key: 'slow',
        label: 'Still carry it with a dependency slow',
        earned: share(worst.limit.rps, spec.loadRps, POINTS.slow),
        max: POINTS.slow,
        detail: `With ${worst.label} ${worst.factor}x slower it takes ${rps(worst.limit.rps)}.`,
      });
    }
  }

  const per = summary?.perThousandRps ?? null;
  // A cheap design that cannot carry the load has not met the brief.
  const carries = carry >= spec.loadRps;
  lines.push({
    key: 'budget',
    label: `Stay under $${spec.maxPerThousandRps.toLocaleString('en-US')} a month for each 1,000 rps`,
    earned:
      carries && per !== null && per <= spec.maxPerThousandRps ? POINTS.budget : 0,
    max: POINTS.budget,
    detail:
      summary === null
        ? 'Pick a cloud to price the design.'
        : per === null
          ? 'A price could not be worked out: nothing in the design has one.'
          : `It costs $${Math.round(per).toLocaleString('en-US')} a month for each 1,000 rps.${carries ? '' : ' It counts once the design carries the load.'}`,
  });

  const points = lines.reduce((s, l) => s + l.earned, 0);
  const max = lines.reduce((s, l) => s + l.max, 0);
  const ratio = max > 0 ? points / max : 0;
  const grade =
    ratio >= 1 ? 'Gold' : ratio >= 0.8 ? 'Silver' : ratio >= 0.6 ? 'Bronze' : 'Not yet';
  return { points, max, lines, skipped, grade };
}

/** A line to paste next to someone else's: the week, the points, and what was met. */
export function resultLine(spec: WeeklySpec, score: Score): string {
  const met = score.lines
    .map((l) => `${l.key} ${l.earned === l.max ? 'ok' : `${l.earned}/${l.max}`}`)
    .join(', ');
  return `Headroom ${spec.id} "${spec.title}" (${rps(spec.loadRps)}): ${score.points}/${score.max} ${score.grade} - ${met}`;
}
