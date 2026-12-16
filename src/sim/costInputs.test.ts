import { describe, expect, it } from 'vitest';
import { sanitizeCostInputs, sanitizePartial } from './costInputs';

/** Cost figures from a link are someone else's input: only sane numbers survive. */

describe('sanitizing cost inputs', () => {
  it('keeps known keys that are finite numbers, clamped to their range', () => {
    expect(
      sanitizePartial({ payloadKb: 12, readShare: 4, storedGb: -3, jobMinutes: 7 }),
    ).toEqual({ payloadKb: 12, readShare: 1, storedGb: 0, jobMinutes: 7 });
  });

  it('drops what is not a number, and what it does not know', () => {
    expect(
      sanitizePartial({
        payloadKb: '9',
        storedGb: Number.NaN,
        readShare: Infinity,
        bogus: 1,
        jobMinutes: null,
      }),
    ).toEqual({});
    expect(sanitizePartial([1, 2])).toEqual({});
    expect(sanitizePartial(null)).toEqual({});
  });

  it('keeps a part only if the design holds it', () => {
    const known = new Set(['cdn']);
    expect(
      sanitizeCostInputs(
        { nodes: { cdn: { payloadKb: 3 }, ghost: { payloadKb: 4 } } },
        known,
      ),
    ).toEqual({ nodes: { cdn: { payloadKb: 3 } } });
  });

  it('has nothing to say when nothing is left', () => {
    expect(
      sanitizeCostInputs({ assume: { nope: 1 }, nodes: { a: {} } }),
    ).toBeUndefined();
    expect(sanitizeCostInputs('x')).toBeUndefined();
    expect(sanitizeCostInputs(undefined)).toBeUndefined();
  });

  it('is not fooled by a prototype key or a huge list of parts', () => {
    const raw = JSON.parse(
      '{"nodes":{"__proto__":{"payloadKb":1},"a":{"payloadKb":2}}}',
    );
    const out = sanitizeCostInputs(raw);
    expect(Object.keys(out?.nodes ?? {})).toContain('a');
    const many: Record<string, unknown> = {};
    for (let i = 0; i < 5000; i++) many[`n${i}`] = { payloadKb: 1 };
    expect(Object.keys(sanitizeCostInputs({ nodes: many })?.nodes ?? {}).length).toBe(
      1000,
    );
  });
});
