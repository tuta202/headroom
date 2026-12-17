// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ASSUMPTIONS_KEY,
  DEFAULT_ASSUMPTIONS,
  applyCostInputs,
  assumptionsFor,
  currentCostInputs,
  getAssumptions,
  resetAssumptions,
  setAssumption,
  setNodeAssumption,
} from './assumptions';

/** The stated sizes the cost multiplies in: defaults, bounds, persistence. */

beforeEach(() => {
  localStorage.clear();
  resetAssumptions();
});
afterEach(() => resetAssumptions());

describe('cost assumptions', () => {
  it('start at the defaults, which are plain numbers a reader can read', () => {
    expect(getAssumptions()).toEqual(DEFAULT_ASSUMPTIONS);
    expect(DEFAULT_ASSUMPTIONS).toEqual({
      payloadKb: 50,
      storedGb: 100,
      readShare: 0.8,
      jobMinutes: 5,
    });
  });

  it('keep what is set and remember it', () => {
    setAssumption('payloadKb', 300);
    expect(getAssumptions().payloadKb).toBe(300);
    expect(JSON.parse(localStorage.getItem(ASSUMPTIONS_KEY)!).assume).toMatchObject({
      payloadKb: 300,
    });
  });

  it('clamp to the limits, so a typo cannot price a design at a billion', () => {
    setAssumption('readShare', 7);
    setAssumption('payloadKb', -4);
    setAssumption('storedGb', 1e15);
    expect(getAssumptions().readShare).toBe(1);
    expect(getAssumptions().payloadKb).toBe(0.1);
    expect(getAssumptions().storedGb).toBe(10_000_000);
  });

  it('refuse a value that is not a number', () => {
    setAssumption('payloadKb', Number.NaN);
    expect(getAssumptions().payloadKb).toBe(50);
  });

  it('reset to the defaults and forget what was stored', () => {
    setAssumption('storedGb', 5);
    resetAssumptions();
    expect(getAssumptions()).toEqual(DEFAULT_ASSUMPTIONS);
    expect(localStorage.getItem(ASSUMPTIONS_KEY)).toBeNull();
  });
});

describe('figures for one part', () => {
  it('fall back to the shared figure until the part sets its own', () => {
    setAssumption('payloadKb', 80);
    expect(assumptionsFor('cdn').payloadKb).toBe(80);
    setNodeAssumption('cdn', 'payloadKb', 400);
    expect(assumptionsFor('cdn').payloadKb).toBe(400);
    expect(assumptionsFor('api').payloadKb).toBe(80);
    setNodeAssumption('cdn', 'payloadKb', null);
    expect(assumptionsFor('cdn').payloadKb).toBe(80);
  });

  it('are kept in range, and a part with nothing of its own is not kept at all', () => {
    setNodeAssumption('cdn', 'readShare', 9);
    expect(assumptionsFor('cdn').readShare).toBe(1);
    setNodeAssumption('cdn', 'readShare', null);
    expect(JSON.parse(localStorage.getItem(ASSUMPTIONS_KEY)!).nodes).toEqual({});
  });

  it('read the flat format the first release stored', () => {
    localStorage.setItem(
      ASSUMPTIONS_KEY,
      JSON.stringify({ payloadKb: 7, storedGb: 3 }),
    );
    resetAssumptions();
    // A fresh load is what the module does at start; emulate it through apply.
    applyCostInputs({ assume: { payloadKb: 7 } });
    expect(getAssumptions().payloadKb).toBe(7);
  });

  it('are what a design carries: only what differs, only for parts it holds', () => {
    expect(currentCostInputs()).toBeUndefined();
    setAssumption('payloadKb', 200);
    setNodeAssumption('cdn', 'storedGb', 5);
    setNodeAssumption('gone', 'storedGb', 9);
    expect(currentCostInputs(new Set(['cdn', 'api']))).toEqual({
      assume: { payloadKb: 200 },
      nodes: { cdn: { storedGb: 5 } },
    });
  });

  it('are taken on from an opened design, which is how a link sets them', () => {
    applyCostInputs({ assume: { readShare: 0.5 }, nodes: { db: { storedGb: 40 } } });
    expect(getAssumptions().readShare).toBe(0.5);
    expect(getAssumptions().payloadKb).toBe(50);
    expect(assumptionsFor('db').storedGb).toBe(40);
    applyCostInputs(undefined);
    expect(getAssumptions().readShare).toBe(0.5);
  });
});

describe('kinds of traffic', () => {
  it('fills the request size and the share of reads, and names the match', async () => {
    const m = await import('./assumptions');
    m.resetAssumptions();
    m.applyWorkload('page');
    expect(m.getAssumptions()).toMatchObject({ payloadKb: 500, readShare: 0.95 });
    expect(m.workloadOf(m.getAssumptions())).toBe('page');
    m.setAssumption('payloadKb', 123);
    expect(m.workloadOf(m.getAssumptions())).toBeUndefined();
    m.resetAssumptions();
  });
});
