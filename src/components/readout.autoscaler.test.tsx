// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readoutFor } from './Canvas';
import { Engine } from '../sim/engine';
import { defaultConfig, makeNode } from '../sim/presets';
import type { NodeStats, SimNode, Topology } from '../sim/types';

/*
 * What an autoscaler's card on the canvas says about what it is joined to.
 * The target is read from the lines drawn, so it is right before the first
 * tick and while paused, and a controller with nothing drawn from it says so
 * on the node itself and not only in the inspector.
 */

function statsOf(): NodeStats {
  const client = { ...makeNode('client', 0, 0), id: 'c' };
  const api = { ...makeNode('service', 200, 0), id: 'a' };
  const scaler = { ...makeNode('autoscaler', 200, 200), id: 'x' } as SimNode;
  const t: Topology = {
    nodes: [client, api, scaler],
    edges: [
      { id: 'c->a', from: 'c', to: 'a', weight: 1 },
      { id: 'x->a', from: 'x', to: 'a', weight: 1, control: true },
    ],
  };
  const e = new Engine(t, 1);
  for (let i = 0; i < 600; i++) e.advance(1000 / 60);
  return e.snapshot().nodes.x!;
}

describe('an autoscaler on the canvas', () => {
  const stats = statsOf();
  const cfg = defaultConfig('autoscaler');

  it('says it is not wired when nothing is drawn from it', () => {
    const r = readoutFor('autoscaler', stats, cfg, 0, null, null);
    expect(r.primary).toEqual({ value: '-', label: 'not wired' });
    expect(r.health).toBe('warn');
  });

  it('names what it is joined to, cut short when the name is long', () => {
    const named = readoutFor('autoscaler', stats, cfg, 0, null, 'API Server');
    expect(named.primary.label).toBe('of API Server');
    expect(named.primary.value).toMatch(/^\d+%$/);
    const long = readoutFor(
      'autoscaler',
      stats,
      cfg,
      0,
      null,
      'A very long server name',
    );
    expect(long.primary.label).toBe('of A very long…');
  });

  it('keeps the old wording for a caller that does not know its target', () => {
    expect(readoutFor('autoscaler', stats, cfg).primary.label).toBe('watching');
  });
});

describe('the autoscaler panel in the inspector', () => {
  it('names the part it watches, and says what to do when nothing is drawn from it', async () => {
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { Inspector } = await import('./Inspector');
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true;
    const stats = statsOf();
    const scaler = {
      ...makeNode('autoscaler', 0, 0),
      id: 'x',
      label: 'Scaler',
    } as SimNode;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const show = (name: string | undefined, s: NodeStats) =>
      act(() =>
        root.render(
          <Inspector
            node={scaler}
            stats={s}
            onChange={() => {}}
            onDelete={() => {}}
            onRename={() => {}}
            selectedNodes={[scaler]}
            selectedEdgeCount={0}
            watchedName={name}
          />,
        ),
      );
    show('API Server', stats);
    expect(host.textContent).toContain('Watching API Server');
    expect(host.textContent).not.toContain('Watching a,');
    // before the first tick a line may be drawn while the stats still say nothing: the panel follows the line
    show('API Server', { ...stats, watchedId: '' });
    expect(host.textContent).not.toContain('Not wired to anything yet');
    expect(host.textContent).toContain('of API Server');
    show(undefined, { ...stats, watchedId: '' });
    expect(host.textContent).toContain('Not wired to anything yet');
    act(() => root.unmount());
    host.remove();
  });
});
