import { Engine } from '../sim/engine';
import { defaultConfig } from '../sim/presets';
import type { Topology } from '../sim/types';

/* ==========================================================================
   Does the engine agree with queueing theory where theory has an answer?

   The numbers this project shows are measured from a simulation, which makes
   them only as good as the simulation. For one small case the maths is known
   exactly (a single tier with Poisson arrivals and a fixed number of servers),
   so the engine can be checked against it. This file holds the theory and the
   measurement; calibration.test.ts holds the tolerance, and docs/calibration.md
   reports what the two said when it was last run.

   What this does NOT show is that the engine matches a real system. Real
   software has warm-up, garbage collection, noisy neighbours and skewed
   requests, none of which is modelled (see learn/modelLimits.ts).
   ========================================================================== */

/**
 * Probability that an arrival has to wait (Erlang C), for `servers` servers
 * offered `load` erlangs (arrival rate times mean service time).
 */
export function erlangC(servers: number, load: number): number {
  if (!(load >= 0) || load >= servers) return 1;
  let term = 1;
  let sum = 1;
  for (let k = 1; k < servers; k++) {
    term *= load / k;
    sum += term;
  }
  const top = (term * load) / servers / (1 - load / servers);
  return top / (sum + top);
}

/**
 * Mean time a request spends in an M/M/c system, waiting plus served, in the
 * unit of `serviceMs`. Exact for Poisson arrivals and exponential service.
 */
export function mmcMeanSojournMs(
  servers: number,
  arrivalsPerS: number,
  serviceMs: number,
): number {
  const load = (arrivalsPerS * serviceMs) / 1000;
  const wait = (erlangC(servers, load) * serviceMs) / (servers - load);
  return serviceMs + wait;
}

/**
 * Mean wait of an M/G/c system by Allen-Cunneen's approximation, for service
 * with squared coefficient of variation `cv * cv`. Exact for cv = 1; for cv = 0
 * (M/D/c) it is an approximation, so it is checked more loosely.
 */
export function mgcMeanSojournMs(
  servers: number,
  arrivalsPerS: number,
  serviceMs: number,
  cv: number,
): number {
  const load = (arrivalsPerS * serviceMs) / 1000;
  const wait = (erlangC(servers, load) * serviceMs) / (servers - load);
  return serviceMs + (wait * (1 + cv * cv)) / 2;
}

export interface Measured {
  /** Mean time from sent to answered, in ms, over the measured window. */
  meanMs: number;
  /** Requests finished a second over the window. */
  throughput: number;
  /** Share of requests that failed, 0..1. */
  failed: number;
}

/**
 * One client in front of one service with `servers` slots, run until it settles
 * and then measured. Nothing else is in the way: no balancer, no failures, a
 * queue deep enough that nothing is shed.
 */
export interface TierOptions {
  seed?: number;
  /** Simulated seconds let go by before measuring. */
  warmupS?: number;
  /** Simulated seconds measured. */
  windowS?: number;
  /** Queue depth before a request is shed. */
  queueLimit?: number;
  /** How long the client waits before giving up, in ms; 0 waits for ever. */
  clientTimeoutMs?: number;
}

export function measureTier(
  servers: number,
  arrivalsPerS: number,
  serviceMs: number,
  cv: number,
  opts: TierOptions = {},
): Measured {
  const { seed = 1, warmupS = 30, windowS = 240, queueLimit = 100_000 } = opts;
  const topology: Topology = {
    nodes: [
      {
        id: 'c',
        kind: 'client',
        label: 'client',
        x: 0,
        y: 0,
        config: {
          ...defaultConfig('client'),
          rps: arrivalsPerS,
          traffic: 'steady',
          ...(opts.clientTimeoutMs === undefined
            ? {}
            : { timeoutMs: opts.clientTimeoutMs }),
        },
      },
      {
        id: 's',
        kind: 'service',
        label: 'service',
        x: 1,
        y: 0,
        config: {
          ...defaultConfig('service'),
          capacity: servers,
          instances: 1,
          serviceMs,
          serviceCv: cv,
          queueLimit,
          errorRate: 0,
          timeoutMs: 0,
          retries: 0,
        },
      },
    ],
    edges: [{ id: 'e', from: 'c', to: 's', weight: 1 }],
  };
  const engine = new Engine(topology, seed);
  const step = 1000 / 60;
  const warm = warmupS * 1000;
  const end = warm + windowS * 1000;
  for (let t = 0; t < warm; t += step) engine.advance(step);
  engine.startTally();
  for (let t = warm; t < end; t += step) engine.advance(step);
  engine.stopTally();
  const tally = engine.readTally();
  if (tally === null) throw new Error('tally missing after a run');
  let sum = 0;
  for (const v of tally.latencies) sum += v;
  const n = tally.latencies.length;
  return {
    meanMs: n > 0 ? sum / n : NaN,
    throughput: tally.completed / ((tally.toMs - tally.fromMs) / 1000),
    failed: tally.arrived > 0 ? tally.failed / tally.arrived : 0,
  };
}
