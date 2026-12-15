import { describe, expect, it } from 'vitest';
import { CHALLENGES } from './challenges';
import { judge, startDesign } from './judge';
import type { Topology } from './types';

/*
 * The availability zone briefs and the Auto Scaling one. Each has to fail as it is handed over
 * and pass with the one change its lesson names, or it is not a brief: it is
 * either solved already or not solvable. The numbers in the lessons were read
 * from these same runs.
 */

function brief(id: string) {
  const c = CHALLENGES.find((x) => x.id === id);
  if (!c) throw new Error(`no challenge ${id}`);
  return c;
}

const set = (t: Topology, id: string, cfg: Record<string, number>): Topology => ({
  ...t,
  nodes: t.nodes.map((n) =>
    n.id === id ? { ...n, config: { ...n.config, ...cfg } } : n,
  ),
});

const SLOW = { timeout: 180_000 };

describe('survive-a-zone', () => {
  const c = brief('survive-a-zone');
  const start = startDesign(c);
  it('fails as handed over, with a 20 second health check', SLOW, () => {
    expect(judge(c, start).status).toBe('goal-missed');
  });
  it('passes with a 5 second health check and no added room', SLOW, () => {
    expect(judge(c, set(start, 'alb', { healthCheckMs: 5000 })).status).toBe('passed');
  });
  it('still fails with an 8 second check, so the number matters', SLOW, () => {
    expect(judge(c, set(start, 'alb', { healthCheckMs: 8000 })).status).toBe(
      'goal-missed',
    );
  });
});

describe('size-the-surviving-zone', () => {
  const c = brief('size-the-surviving-zone');
  const start = startDesign(c);
  it('fails as handed over, with 8 slots a zone', SLOW, () => {
    expect(judge(c, start).status).toBe('goal-missed');
  });
  it('passes once each server can carry the whole load', SLOW, () => {
    const solved = set(set(start, 'server-a', { capacity: 16 }), 'server-b', {
      capacity: 16,
    });
    expect(judge(c, solved).status).toBe('passed');
  });
});

describe('fail-over-the-database', () => {
  const c = brief('fail-over-the-database');
  const start = startDesign(c);
  it('fails as handed over, with a 1 slot standby', SLOW, () => {
    expect(judge(c, start).status).toBe('goal-missed');
  });
  it('passes once the standby can carry what the primary did', SLOW, () => {
    expect(judge(c, set(start, 'db-b', { capacity: 4 })).status).toBe('passed');
  });
});

describe('raise-the-ceiling', () => {
  const c = brief('raise-the-ceiling');
  const start = startDesign(c);
  it('fails as handed over, with a ceiling of 5 machines', SLOW, () => {
    expect(judge(c, start).status).toBe('goal-missed');
  });
  it('passes once the ceiling is above what the load needs', SLOW, () => {
    expect(judge(c, set(start, 'scaler', { maxCapacity: 8 })).status).toBe('passed');
  });
  it(
    'still fails with a faster autoscaler, because the ceiling is the limit',
    SLOW,
    () => {
      expect(
        judge(c, set(start, 'scaler', { cooldownMs: 1000, warmupMs: 1000 })).status,
      ).toBe('goal-missed');
    },
  );
});

describe('messages-that-come-back', () => {
  const c = brief('messages-that-come-back');
  const start = startDesign(c);
  it('fails as handed over, with a queue timeout shorter than the work', SLOW, () => {
    expect(judge(c, start).status).toBe('goal-missed');
  });
  it('passes once the timeout is longer than the slowest normal message', SLOW, () => {
    expect(judge(c, set(start, 'retryq', { timeoutMs: 3000 })).status).toBe('passed');
  });
  it('still fails with more tries, because the cause is the timeout', SLOW, () => {
    expect(judge(c, set(start, 'retryq', { retries: 6 })).status).toBe('goal-missed');
  });
});
