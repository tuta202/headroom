// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Cost } from './Cost';
import { setPreference } from '../content/preferences';
import { loadVendor } from '../content/vendors/lookup';
import {
  resetAssumptions,
  setAssumption,
  setNodeAssumption,
} from '../content/vendors/assumptions';
import { defaultConfig } from '../sim/presets';
import type { NodeKind, SimNode } from '../sim/types';

/**
 * The cost panel with the lines beyond hours: what it lists for each cloud,
 * that what rests on an assumption is marked, and that the lines add up.
 */

let container: HTMLDivElement;
let root: Root;

const part = (id: string, kind: NodeKind, label: string): SimNode => ({
  id,
  kind,
  label,
  x: 0,
  y: 0,
  config: defaultConfig(kind),
});

const nodes = [
  part('fn', 'lambda', 'Report function'),
  part('edge', 'cdn', 'Edge cache'),
  part('files', 'objectstore', 'Uploads'),
];
const rates = { fn: 40, edge: 200, files: 20 };
const busy = { fn: 6 };

const render = (props: Partial<Parameters<typeof Cost>[0]> = {}) =>
  act(() => root.render(<Cost nodes={nodes} rates={rates} busy={busy} {...props} />));

const rows = () =>
  [...container.querySelectorAll('.ct-row')].map((r) => ({
    name: r.querySelector('.ct-name')?.textContent ?? '',
    what: r.querySelector('.ct-size')?.textContent ?? '',
    money: r.querySelector('.ct-money')?.textContent ?? '',
  }));

const dollars = (s: string) => Number(s.replace(/[~$,]/g, ''));

// The vendor files load on first use; have them in hand so a render sees them.
beforeAll(async () => {
  await Promise.all([loadVendor('aws'), loadVendor('gcp'), loadVendor('azure')]);
});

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
  setPreference('vendor', 'generic');
  resetAssumptions();
});

describe('the cost panel, beyond hours', () => {
  it('renders nothing with no cloud chosen', () => {
    setPreference('vendor', 'generic');
    render();
    expect(container.textContent).toBe('');
  });

  it('lists each line of the bill by name, for AWS', () => {
    setPreference('vendor', 'aws');
    render();
    const what = rows().map((r) => r.what);
    expect(what).toEqual(
      expect.arrayContaining([
        'Duration',
        'Data transfer out',
        'HTTPS requests',
        'Storage',
        'GET requests',
        'PUT requests',
      ]),
    );
    expect(rows().map((r) => r.name)).toEqual(
      expect.arrayContaining(['Report function', 'Edge cache', 'Uploads']),
    );
  });

  it('lists the lines each other cloud bills', () => {
    setPreference('vendor', 'gcp');
    render();
    expect(
      rows()
        .map((r) => r.what)
        .join('|'),
    ).toContain('CPU and memory while a request runs');
    act(() => root.unmount());
    root = createRoot(container);
    setPreference('vendor', 'azure');
    render();
    expect(rows().map((r) => r.what)).toEqual(
      expect.arrayContaining(['Execution time', 'Executions', 'Storage']),
    );
  });

  it('marks the lines that rest on an assumption, and not the others', () => {
    setPreference('vendor', 'aws');
    render();
    const byWhat = Object.fromEntries(rows().map((r) => [r.what, r.money]));
    expect(byWhat['Data transfer out']).toMatch(/^~/);
    expect(byWhat['Storage']).toMatch(/^~/);
    expect(byWhat['Duration']).not.toMatch(/^~/);
    expect(container.textContent).toContain('Marked ~ uses what you assumed');
  });

  it('adds up to the total shown, within the rounding of each line', () => {
    setPreference('vendor', 'aws');
    render();
    const sum = rows().reduce((a, r) => a + dollars(r.money), 0);
    const total = dollars(container.querySelector('.mx-readout')!.textContent ?? 'NaN');
    expect(Math.abs(sum - total)).toBeLessThan(total * 0.01 + 0.05);
  });

  it("moves with the figures: a larger request costs more, and a part's own wins", () => {
    setPreference('vendor', 'aws');
    render();
    const edge = () =>
      dollars(
        rows().find((r) => r.name === 'Edge cache' && r.what === 'Data transfer out')!
          .money,
      );
    const base = edge();
    act(() => setAssumption('payloadKb', 500));
    // ten times the data, but the price falls in steps over the month, so less than ten times the money
    expect(edge()).toBeGreaterThan(base * 5);
    expect(edge()).toBeLessThan(base * 10);
    act(() => setNodeAssumption('edge', 'payloadKb', 50));
    expect(edge()).toBeCloseTo(base, 1);
  });

  it('does not mark a part that is priced by the hour alone', () => {
    setPreference('vendor', 'aws');
    render({ nodes: [part('s', 'service', 'API')], rates: { s: 10 }, busy: {} });
    expect(container.textContent ?? '').not.toContain('Marked ~');
  });

  it('names what it still leaves out, never a price for it', () => {
    setPreference('vendor', 'aws');
    render({
      nodes: [part('e', 'cdn', 'Edge'), part('g', 'graphdb', 'Graph')],
      rates: { e: 5, g: 5 },
      busy: {},
    });
    expect(container.textContent).toContain('Not counted, no size chosen: Graph');
  });
});
