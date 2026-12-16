// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { VendorPanel } from './VendorPanel';
import { setPreference } from '../content/preferences';
import { loadVendor } from '../content/vendors/lookup';
import {
  assumptionsFor,
  getAssumptions,
  resetAssumptions,
  setAssumption,
} from '../content/vendors/assumptions';
import { defaultConfig } from '../sim/presets';
import type { NodeKind } from '../sim/types';

/**
 * The figures a part's bill rests on, in the inspector: only those its product
 * reads, blank meaning the shared figure, and typing sets the part's own.
 */

let container: HTMLDivElement;
let root: Root;

const panel = (kind: NodeKind, nodeId = 'n1') =>
  act(() =>
    root.render(
      <VendorPanel
        nodeId={nodeId}
        kind={kind}
        config={defaultConfig(kind)}
        onChange={vi.fn()}
      />,
    ),
  );

const input = (label: string) =>
  [...container.querySelectorAll<HTMLInputElement>('input.vp-number-input')].find((i) =>
    (i.getAttribute('aria-label') ?? '').startsWith(label),
  );

function type(el: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )!.set!;
  act(() => {
    set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

// The vendor files load on first use; have them in hand so a render sees them.
beforeAll(async () => {
  await Promise.all([loadVendor('aws'), loadVendor('gcp'), loadVendor('azure')]);
});

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;
  localStorage.clear();
  resetAssumptions();
  setPreference('vendor', 'aws');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setPreference('vendor', 'generic');
  resetAssumptions();
});

describe('what a part is billed on, in the inspector', () => {
  it('offers only the figures this product reads', () => {
    panel('cdn');
    expect(input('Size of a request')).toBeTruthy();
    expect(input('Data held')).toBeUndefined();
    expect(input('Share of reads')).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(container);
    panel('objectstore');
    // A bucket bills what it holds and its reads and writes, not the bytes moved.
    expect(input('Size of a request')).toBeUndefined();
    expect(input('Data held')).toBeTruthy();
    expect(input('Share of reads')).toBeTruthy();
    act(() => root.unmount());
    root = createRoot(container);
    panel('shard');
    // A table bills units of a request's size, what it holds, and reads apart from writes.
    expect(input('Size of a request')).toBeTruthy();
    expect(input('Data held')).toBeTruthy();
    expect(input('Share of reads')).toBeTruthy();
  });

  it('offers nothing for a part billed by the hour alone', () => {
    panel('cache');
    expect(container.querySelector('.vp-billed')).toBeNull();
  });

  it('offers the request size for a part that can answer a client, for its data out', () => {
    panel('service');
    expect(input('Size of a request')).toBeTruthy();
    expect(input('Data held')).toBeUndefined();
  });

  it('shows the shared figure as the blank, and says so to a screen reader', () => {
    setAssumption('payloadKb', 120);
    panel('cdn');
    const el = input('Size of a request')!;
    expect(el.value).toBe('');
    expect(el.placeholder).toBe('120');
    expect(el.getAttribute('aria-label')).toContain(
      'Blank uses the shared figure, 120',
    );
  });

  it("writes what is typed as this part's own, and blank gives it back", () => {
    panel('cdn', 'edge');
    type(input('Size of a request')!, '400');
    expect(assumptionsFor('edge').payloadKb).toBe(400);
    expect(getAssumptions().payloadKb).toBe(50);
    expect(assumptionsFor('other').payloadKb).toBe(50);
    expect(input('Size of a request')!.value).toBe('400');
    type(input('Size of a request')!, '');
    expect(assumptionsFor('edge').payloadKb).toBe(50);
  });

  it('takes a share as a percentage', () => {
    panel('objectstore', 'bucket');
    type(input('Share of reads')!, '95');
    expect(assumptionsFor('bucket').readShare).toBeCloseTo(0.95, 6);
  });

  it('is absent with no cloud chosen', () => {
    setPreference('vendor', 'generic');
    panel('cdn');
    expect(container.querySelector('.vp-billed')).toBeNull();
  });
});
