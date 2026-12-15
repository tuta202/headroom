// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Review } from './Review';
import { PRESETS } from '../sim/presets';
import type { Topology } from '../sim/types';

/**
 * The review dialog: what it says for a design with problems, for one with
 * none, and for an empty canvas, and that "Show on the canvas" hands the
 * parts to the app and closes.
 */

let container: HTMLDivElement;
let root: Root;

const topo = (id: string): Topology => PRESETS.find((p) => p.id === id)!.topology;

function mount(props: Partial<Parameters<typeof Review>[0]> & { topology: Topology }) {
  const onClose = vi.fn();
  const onShow = vi.fn();
  act(() => root.render(<Review open onClose={onClose} onShow={onShow} {...props} />));
  return { onClose, onShow };
}

const text = () => document.body.textContent ?? '';

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

describe('the design review', () => {
  it('lists what it found, worst first, with a way out of each', () => {
    mount({ topology: topo('load-balanced') });
    expect(
      document.querySelector('[role="dialog"]')?.getAttribute('aria-labelledby'),
    ).toBe('rv-title');
    expect(text()).toContain('Database is one failure away from zero');
    expect(text()).toContain('never notices a dead target');
    const groups = [...document.querySelectorAll('.rv-group-title')].map(
      (g) => g.textContent,
    );
    expect(groups).toEqual(['Fix first', 'Worth fixing']);
    expect(text()).toContain('Try:');
  });

  it('puts a word on every level, not only a colour', () => {
    mount({ topology: topo('multi-az') });
    const chips = [...document.querySelectorAll('.rv-chip')].map((c) => c.textContent);
    expect(chips.length).toBeGreaterThan(0);
    for (const c of chips) expect(c).toMatch(/Fix first|Worth fixing|Good to know/);
  });

  it('says what was not checked, so a clean result is not read as a proof', () => {
    mount({ topology: topo('aws-serverless') });
    expect(text()).toContain('Nothing found in the wiring');
    expect(text()).toContain('not a proof');
    expect(text()).toContain('Not checked: security, cost');
  });

  it('asks for something on the canvas when there is nothing', () => {
    mount({ topology: { nodes: [], edges: [] } });
    expect(text()).toContain('Add something to the canvas first.');
  });

  it('hands the parts to the app and closes when asked to show them', () => {
    const { onShow, onClose } = mount({ topology: topo('load-balanced') });
    const show = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === 'Show on the canvas',
    );
    expect(show).toBeDefined();
    act(() => show!.click());
    expect(onShow).toHaveBeenCalledWith(['db']);
    expect(onClose).toHaveBeenCalled();
  });

  it('closes on Escape', () => {
    const { onClose } = mount({ topology: topo('load-balanced') });
    act(() => {
      document
        .querySelector('[role="dialog"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('renders nothing while closed', () => {
    act(() =>
      root.render(
        <Review
          open={false}
          onClose={() => {}}
          onShow={() => {}}
          topology={topo('load-balanced')}
        />,
      ),
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
