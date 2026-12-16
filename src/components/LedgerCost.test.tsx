// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LedgerCost } from './LedgerCost';
import { setPreference } from '../content/preferences';
import { Engine } from '../sim/engine';
import { PRESETS } from '../sim/presets';
import type { SimSnapshot, Topology } from '../sim/types';

/**
 * The cost in the strip under the canvas: what it says with no cloud chosen,
 * with one, and that the figure follows the load rather than being fixed.
 */

let container: HTMLDivElement;
let root: Root;

const topo = (id: string): Topology =>
  structuredClone(PRESETS.find((p) => p.id === id)!.topology);

/** A snapshot of the design after it has run for a while at its own load. */
function snapshotOf(t: Topology, seconds = 6): SimSnapshot {
  const e = new Engine(t, 1);
  for (let i = 0; i < seconds * 60; i++) e.advance(1000 / 60);
  return structuredClone(e.snapshot());
}

const text = () => container.textContent ?? '';

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;
  localStorage.clear();
  setPreference('vendor', 'generic');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

describe('the cost in the ledger', () => {
  it('points at the setting when no cloud is chosen, and prices nothing', () => {
    const t = topo('multi-az');
    act(() => root.render(<LedgerCost nodes={t.nodes} snapshot={snapshotOf(t)} />));
    expect(text()).toContain('choose a cloud');
    expect(text()).not.toContain('$');
  });

  it('shows a month and a million requests, with "about" while sizes are estimated', async () => {
    const t = topo('multi-az');
    setPreference('vendor', 'aws');
    act(() => root.render(<LedgerCost nodes={t.nodes} snapshot={snapshotOf(t)} />));
    for (let i = 0; i < 40 && !text().includes('$'); i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 25));
      });
    }
    expect(text()).toMatch(
      /Cost about \$[\d,.]+\/mo, about \$[\d,.]+ per million requests/,
    );
    const title = container.querySelector('.cv-ledger-cost')?.getAttribute('title');
    expect(title).toContain('Estimated');
    expect(title).toContain('Not counted: Load balancer');
  });

  it('prices a million requests lower when the same boxes carry more load', async () => {
    setPreference('vendor', 'aws');
    const light = topo('multi-az');
    const heavy = topo('multi-az');
    for (const n of heavy.nodes) if (n.kind === 'client') n.config.rps = 500;
    const perMillion = async (t: Topology): Promise<number> => {
      act(() => root.render(<LedgerCost nodes={t.nodes} snapshot={snapshotOf(t)} />));
      for (let i = 0; i < 40 && !text().includes('$'); i++) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 25));
        });
      }
      const m = /about \$([\d,.]+) per million/.exec(text());
      return Number((m?.[1] ?? 'NaN').replace(/,/g, ''));
    };
    const a = await perMillion(light);
    const b = await perMillion(heavy);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeLessThan(a);
  });
});
