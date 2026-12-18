// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Palette } from './Palette';
import { candidateFor } from '../learn/wiring';

const focus = (end: 'in' | 'out') => ({
  nodeId: 'a',
  kind: 'service' as const,
  label: 'API Server',
  end,
});

function rows(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>('.pal-row[data-kind]')];
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(ui: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(ui));
  return {
    container: host,
    unmount: () => {
      act(() => root?.unmount());
      host?.remove();
      root = null;
    },
  };
}

describe('Palette wire focus', () => {
  it('marks nothing without a focus', () => {
    const { container } = render(<Palette onAdd={vi.fn()} />);
    expect(container.querySelector('[data-fit]')).toBeNull();
    expect(container.querySelector('.pal-focus')).toBeNull();
  });

  it('names the end and the part, hides nothing, and keeps the order', () => {
    const plain = render(<Palette onAdd={vi.fn()} />);
    const before = rows(plain.container).map((r) => r.dataset.kind);
    plain.unmount();
    const { container } = render(<Palette onAdd={vi.fn()} wireFocus={focus('out')} />);
    expect(container.querySelector('.pal-focus')?.textContent).toContain('Sends to');
    expect(container.querySelector('.pal-focus')?.textContent).toContain('API Server');
    expect(rows(container).map((r) => r.dataset.kind)).toEqual(before);
  });

  it('uses the sender direction for the Fed by end', () => {
    const { container } = render(<Palette onAdd={vi.fn()} wireFocus={focus('in')} />);
    expect(container.querySelector('.pal-focus')?.textContent).toContain('Fed by');
    for (const r of rows(container)) {
      const kind = r.dataset.kind as never;
      expect(r.dataset.fit).toBe(candidateFor('service', 'in', kind).fit);
    }
  });

  it('marks an autoscaler target as breaking and still adds it on click', () => {
    const onAdd = vi.fn();
    const { container } = render(<Palette onAdd={onAdd} wireFocus={focus('out')} />);
    const row = container.querySelector<HTMLElement>(
      '.pal-row[data-kind="autoscaler"]',
    )!;
    expect(row.dataset.fit).toBe('breaks');
    expect(row.getAttribute('title')).toMatch(/takes no requests/);
    act(() => row.click());
    expect(onAdd).toHaveBeenCalledWith('autoscaler');
  });

  it('shows an example count only where the examples measure one', () => {
    const { container } = render(<Palette onAdd={vi.fn()} wireFocus={focus('out')} />);
    const seen = rows(container).filter((r) => r.dataset.fit === 'seen');
    expect(seen.length).toBeGreaterThan(0);
    for (const r of seen) {
      const k = r.dataset.kind as never;
      const n = candidateFor('service', 'out', k).count;
      if (n > 0) expect(r.textContent).toContain(`${n} example`);
    }
    expect(container.textContent).not.toContain('NaN');
  });
});
