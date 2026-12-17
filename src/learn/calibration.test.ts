import { describe, expect, it } from 'vitest';
import {
  erlangC,
  measureTier,
  mgcMeanSojournMs,
  mmcMeanSojournMs,
} from './calibration';

/**
 * The engine against queueing theory, on one tier: Poisson arrivals, `c`
 * servers, mean service time `s` ms. The client never gives up (a deadline
 * would drop the slowest requests from the mean and lower it), each run is 20
 * simulated minutes, and three seeds are averaged: one run of a heavily loaded
 * server is noisy, up to about 11% either way in the table, because its waits
 * have a long tail. docs/calibration.md lists what these printed.
 */
const SEEDS = [1, 2, 3];
const RUN = { windowS: 1200, clientTimeoutMs: 0 } as const;

/** The mean over the seeds. */
function meanOver(c: number, lam: number, s: number, cv: number): number {
  const xs = SEEDS.map((seed) => measureTier(c, lam, s, cv, { seed, ...RUN }).meanMs);
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

const near = (got: number, want: number, tol: number) =>
  expect(Math.abs(got - want) / want).toBeLessThanOrEqual(tol);

describe('the theory itself', () => {
  it('knows the textbook values', () => {
    // M/M/1: the chance of waiting is the utilisation.
    expect(erlangC(1, 0.5)).toBeCloseTo(0.5, 12);
    // M/M/2 at 1 erlang (half busy): 1/3.
    expect(erlangC(2, 1)).toBeCloseTo(1 / 3, 12);
    // M/M/1 mean time in system is s / (1 - rho).
    expect(mmcMeanSojournMs(1, 10, 50)).toBeCloseTo(100, 9);
    expect(mgcMeanSojournMs(1, 10, 50, 1)).toBeCloseTo(100, 9);
  });
});

describe('the engine on a single tier', () => {
  const cases: [servers: number, serviceMs: number, rho: number][] = [
    [1, 50, 0.5],
    [4, 50, 0.7],
    [4, 50, 0.9],
    [16, 100, 0.85],
  ];

  for (const [c, s, rho] of cases) {
    const lam = (rho * c * 1000) / s;
    it(`exponential service, ${c} server${c === 1 ? '' : 's'} at ${rho * 100}% busy: mean time in system matches M/M/c`, () => {
      near(meanOver(c, lam, s, 1), mmcMeanSojournMs(c, lam, s), 0.08);
      const m = measureTier(c, lam, s, 1, { ...RUN });
      near(m.throughput, lam, 0.03);
      expect(m.failed).toBe(0);
    });

    it(`fixed service time, ${c} server${c === 1 ? '' : 's'} at ${rho * 100}% busy: mean time in system matches M/D/c to the approximation`, () => {
      // Allen-Cunneen is an approximation for fixed service times, but the
      // fixed case is also the quieter one to measure.
      near(meanOver(c, lam, s, 0), mgcMeanSojournMs(c, lam, s, 0), 0.05);
    });
  }

  it('cannot finish more than its servers allow, and sheds the rest when its queue is short', () => {
    // 4 servers at 50 ms is 80 a second; offered 96 (120% busy), queue of 50.
    const m = measureTier(4, 96, 50, 1, { queueLimit: 50 });
    near(m.throughput, 80, 0.04);
    expect(m.failed).toBeGreaterThan(0.1);
  });

  it('collapses past its limit when the queue is deep: every request outwaits the client', () => {
    // Same load, nothing shed: the line grows without end, each request waits
    // longer than the client's 1 s deadline, and none of them counts as served.
    const m = measureTier(4, 96, 50, 1);
    expect(m.failed).toBeGreaterThan(0.9);
  });

  it('is deterministic: the same seed gives the same numbers', () => {
    expect(measureTier(4, 56, 50, 1).meanMs).toBe(measureTier(4, 56, 50, 1).meanMs);
  });
});
