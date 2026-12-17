// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Recipes } from './Recipes';
import { Review } from './Review';
import { EmptyCanvas } from './EmptyCanvas';
import { StartHere } from '../learn/interview/StartHere';
import { PRESETS, defaultConfig } from '../sim/presets';
import type { Topology } from '../sim/types';
import type { Applied } from '../learn/recipes';

/**
 * The recipes dialog: it lists the patterns, opens one at its steps, builds it
 * on the design it is given, says plainly when it cannot, and is reachable
 * from the places a newcomer is sent from.
 */

let container: HTMLDivElement;
let root: Root;

const topo = (id: string): Topology =>
  structuredClone(PRESETS.find((p) => p.id === id)!.topology);
const text = () => document.body.textContent ?? '';
const button = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(label),
  ) as HTMLButtonElement | undefined;

function mount(props: Partial<Parameters<typeof Recipes>[0]> = {}) {
  const onClose = vi.fn();
  const onApply = vi.fn<(a: Applied) => void>();
  const onShow = vi.fn();
  act(() =>
    root.render(
      <Recipes
        open
        onClose={onClose}
        topology={topo('single-server')}
        selectedIds={[]}
        onApply={onApply}
        onShow={onShow}
        {...props}
      />,
    ),
  );
  return { onClose, onApply, onShow };
}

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

describe('the recipes dialog', () => {
  it('lists every pattern and opens none until asked', () => {
    mount();
    for (const t of [
      'Add more servers when load rises',
      'Spread reads over copies of the database',
      'Put a cache in front of the database',
      'Survive losing a zone',
    ])
      expect(text()).toContain(t);
    expect(text()).not.toContain('Build it for me');
  });

  it('opens at the recipe it was sent to and shows its steps', () => {
    mount({ focusId: 'autoscaling' });
    expect(text()).toContain('Build it for me');
    expect(text()).toContain('The line is dashed');
    expect(
      button('Add more servers when load rises')!.getAttribute('aria-expanded'),
    ).toBe('true');
  });

  it('builds on the design it is given, hands the app the result, and says what it did', () => {
    const { onApply } = mount({ focusId: 'cache-aside' });
    act(() => button('Build it for me')!.click());
    expect(onApply).toHaveBeenCalledTimes(1);
    const applied = onApply.mock.calls[0]![0];
    expect(applied.topology.nodes.some((n) => n.kind === 'cache')).toBe(true);
    expect(text()).toContain('Done.');
    expect(button('Show on the canvas')).toBeDefined();
  });

  it('selects the part the reader chose, not just the first', () => {
    const t = topo('load-balanced');
    const servers = t.nodes.filter((n) => n.kind === 'service');
    const chosen = servers[servers.length - 1]!;
    const { onApply } = mount({
      topology: t,
      selectedIds: [chosen.id],
      focusId: 'autoscaling',
    });
    act(() => button('Build it for me')!.click());
    const applied = onApply.mock.calls[0]![0];
    expect(applied.topology.edges.some((e) => e.to === chosen.id && e.control)).toBe(
      true,
    );
  });

  it('says why it cannot, and changes nothing', () => {
    const empty: Topology = {
      nodes: [
        {
          id: 'c',
          kind: 'client',
          label: 'Client',
          x: 0,
          y: 0,
          config: defaultConfig('client'),
        },
      ],
      edges: [],
    };
    const { onApply } = mount({ topology: empty, focusId: 'read-replica' });
    act(() => button('Build it for me')!.click());
    expect(onApply).not.toHaveBeenCalled();
    expect(text()).toContain('Not done: Add a database first');
  });

  it('closes on Escape', () => {
    const { onClose } = mount();
    act(() => {
      document
        .querySelector('[role="dialog"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
  });
});

describe('where a newcomer is sent from', () => {
  it('a review finding about wiring offers the recipe, and opens it', () => {
    const t: Topology = {
      nodes: [
        {
          id: 'c',
          kind: 'client',
          label: 'Client',
          x: 0,
          y: 0,
          config: defaultConfig('client'),
        },
        {
          id: 's',
          kind: 'service',
          label: 'API',
          x: 300,
          y: 0,
          config: defaultConfig('service'),
        },
        {
          id: 'a',
          kind: 'autoscaler',
          label: 'Scaler',
          x: 300,
          y: 200,
          config: defaultConfig('autoscaler'),
        },
      ],
      edges: [{ id: 'c->s', from: 'c', to: 's', weight: 1 }],
    };
    const onRecipe = vi.fn();
    const onClose = vi.fn();
    act(() =>
      root.render(
        <Review
          open
          onClose={onClose}
          onShow={vi.fn()}
          onRecipe={onRecipe}
          topology={t}
        />,
      ),
    );
    expect(text()).toContain('Scaler is not joined to anything to scale');
    act(() => button('How to wire it')!.click());
    expect(onRecipe).toHaveBeenCalledWith('autoscaling');
    expect(onClose).toHaveBeenCalled();
  });

  it('the empty canvas and the first-visit card both offer them', () => {
    const onRecipes = vi.fn();
    act(() =>
      root.render(
        <EmptyCanvas
          actions={{
            onStartSimple: vi.fn(),
            onBrowseExamples: vi.fn(),
            onTryChallenge: vi.fn(),
            onRecipes,
          }}
        />,
      ),
    );
    act(() => button('How to wire things')!.click());
    expect(onRecipes).toHaveBeenCalled();

    const onStartRecipes = vi.fn();
    act(() =>
      root.render(
        <StartHere
          questionName="Q"
          questionCount={3}
          onStart={vi.fn()}
          onBrowse={vi.fn()}
          onSkip={vi.fn()}
          onVerify={vi.fn()}
          onRecipes={onStartRecipes}
        />,
      ),
    );
    act(() => button('See how to wire')!.click());
    expect(onStartRecipes).toHaveBeenCalled();
  });
});
