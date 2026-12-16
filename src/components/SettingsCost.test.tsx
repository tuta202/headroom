// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Settings } from './Settings';
import { setPreference } from '../content/preferences';
import { getAssumptions, resetAssumptions } from '../content/vendors/assumptions';

/**
 * The cost assumptions in Settings: shown only once a cloud is chosen, and
 * writing what is typed to the store the cost reads.
 */

let container: HTMLDivElement;
let root: Root;

const render = () =>
  act(() =>
    root.render(
      <Settings
        open
        onClose={vi.fn()}
        onExport={vi.fn()}
        onImport={vi.fn()}
        onCopyLink={vi.fn()}
        onExportImage={vi.fn()}
        onBackup={vi.fn()}
        onRestore={vi.fn()}
      />,
    ),
  );

const field = (key: string) =>
  document.getElementById(`st-cost-${key}`) as HTMLInputElement | null;

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;
  localStorage.clear();
  resetAssumptions();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  setPreference('vendor', 'generic');
  resetAssumptions();
});

describe('cost assumptions in Settings', () => {
  it('are not shown with no cloud chosen, where there is no price to apply them to', () => {
    setPreference('vendor', 'generic');
    render();
    expect(field('payloadKb')).toBeNull();
  });

  it('show the defaults once a cloud is chosen', () => {
    setPreference('vendor', 'aws');
    render();
    expect(field('payloadKb')?.value).toBe('50');
    expect(field('storedGb')?.value).toBe('100');
    expect(field('readShare')?.value).toBe('80');
    expect(document.body.textContent).toContain('These are the defaults');
  });

  it('write what is typed to the store, a share as a fraction', () => {
    setPreference('vendor', 'gcp');
    render();
    type(field('payloadKb')!, '200');
    type(field('readShare')!, '95');
    expect(getAssumptions().payloadKb).toBe(200);
    expect(getAssumptions().readShare).toBeCloseTo(0.95, 6);
  });

  it('hold a number inside its limits, and ignore a blank while it is being typed', () => {
    setPreference('vendor', 'azure');
    render();
    type(field('readShare')!, '250');
    expect(getAssumptions().readShare).toBe(1);
    type(field('payloadKb')!, '');
    expect(getAssumptions().payloadKb).toBe(50);
  });
});
