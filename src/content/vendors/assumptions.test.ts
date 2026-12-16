// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ASSUMPTIONS_KEY,
  DEFAULT_ASSUMPTIONS,
  getAssumptions,
  resetAssumptions,
  setAssumption,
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
    });
  });

  it('keep what is set and remember it', () => {
    setAssumption('payloadKb', 300);
    expect(getAssumptions().payloadKb).toBe(300);
    expect(JSON.parse(localStorage.getItem(ASSUMPTIONS_KEY)!)).toMatchObject({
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
