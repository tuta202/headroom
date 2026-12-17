// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Capacity } from './Capacity';
import { setPreference } from '../content/preferences';
import { PRESETS } from '../sim/presets';
import type { Topology } from '../sim/types';

/**
 * The capacity dialog: it waits to be asked, says what it is doing while it
 * runs, shows the limit and what a zone loss leaves, and hands parts to the
 * app. The numbers themselves are held by learn/capacity.test.ts.
 */

let container: HTMLDivElement;
let root: Root;

const topo = (id: string): Topology =>
  structuredClone(PRESETS.find((p) => p.id === id)!.topology);

function mount(
  props: Partial<Parameters<typeof Capacity>[0]> & { topology: Topology },
) {
  const onClose = vi.fn();
  const onShow = vi.fn();
  act(() =>
    root.render(<Capacity open onClose={onClose} onShow={onShow} {...props} />),
  );
  return { onClose, onShow };
}

const text = () => document.body.textContent ?? '';
const button = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(label),
  ) as HTMLButtonElement | undefined;

async function until(check: () => boolean, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting for the dialog');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
  }
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;
  localStorage.clear();
  // Remembered between renders in this process, so put it back.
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

describe('the capacity dialog', () => {
  it('waits to be asked rather than running on open', () => {
    mount({ topology: topo('single-server') });
    expect(
      document.querySelector('[role="dialog"]')?.getAttribute('aria-labelledby'),
    ).toBe('cp-title');
    expect(button('Work it out')).toBeDefined();
    expect(document.querySelector('.cp-result')).toBeNull();
  });

  it('asks for something on the canvas first when it is empty', () => {
    mount({ topology: { nodes: [], edges: [] } });
    expect(text()).toContain('Add something to the canvas first');
    expect(button('Work it out')).toBeUndefined();
  });

  it('works out a limit, names the part holding it back, and can show it', async () => {
    const { onShow, onClose } = mount({ topology: topo('single-server') });
    await act(async () => button('Work it out')!.click());
    await until(() => document.querySelector('.cp-result') !== null);
    expect(document.querySelector('.cp-big')?.textContent).toMatch(/rps/);
    expect(text()).toContain('headroom');
    expect(text()).toContain('At the load that missed');
    await act(async () => button('Show on the canvas')!.click());
    expect(onShow).toHaveBeenCalledWith(['db']);
    expect(onClose).toHaveBeenCalled();
  });

  it('reports what is left with a zone down, and who would notice', async () => {
    mount({ topology: topo('multi-az') });
    await act(async () => button('Work it out')!.click());
    await until(() => document.querySelector('.cp-result') !== null);
    expect(text()).toContain('Losing a zone');
    expect(text()).toContain('Availability zone a down');
    expect(text()).toContain('20s');
    expect(text()).toContain('Carries today');
  });

  it('offers to price it when no cloud is chosen, and prices it once one is', async () => {
    mount({ topology: topo('multi-az') });
    await act(async () => button('Work it out')!.click());
    await until(() => document.querySelector('.cp-result') !== null);
    expect(text()).toContain('Pick a cloud');
    await act(async () => button('Price it on AWS')!.click());
    await until(() => text().includes('Per 1,000 rps it can take'));
    expect(text()).toContain('Per 1,000 rps it can take');
    expect(text()).toContain('Estimated, no size chosen');
  });

  it('plays a slow dependency, scores the week, and lists what the model leaves out', async () => {
    mount({ topology: topo('multi-az') });
    await act(async () => button('Work it out')!.click());
    await until(() => document.querySelector('.cp-result') !== null);
    expect(text()).toContain('When a dependency gets slow');
    expect(text()).toContain('3x slower');
    // the week's brief, a score out of the points on offer, and a line to copy
    expect(text()).toMatch(/This week: .*\(\d{4}-W\d{2}\)/);
    expect(document.querySelector('.cp-week .cp-big')?.textContent).toMatch(
      /\d+ \/ \d+/,
    );
    expect(button('Copy the result')).toBeDefined();
    // the limits of the model are there to open
    const limits = document.querySelector('details.cp-limits');
    expect(limits?.querySelector('summary')?.textContent).toBe(
      'What this model does not do',
    );
    expect(limits?.textContent).toContain('not of machines');
  });

  it('says what a daily pattern peaks at, and whether the design carries it', async () => {
    const t = topo('multi-az');
    for (const n of t.nodes) if (n.kind === 'client') n.config.traffic = 'diurnal';
    mount({ topology: t });
    await act(async () => button('Work it out')!.click());
    await until(() => document.querySelector('.cp-result') !== null);
    expect(text()).toMatch(
      /Its pattern takes the offered load from \d[\d,]* rps to \d[\d,]* rps at the peak/,
    );
  });

  it('shows a lost region, and a link that comes and goes', async () => {
    mount({ topology: topo('multi-region') });
    await act(async () => button('Work it out')!.click());
    await until(() => document.querySelector('.cp-result') !== null);
    expect(text()).toContain('Losing a region');
    expect(text()).toContain('United States region, taking traffic lost');
    expect(text()).toContain('Show the region');
    expect(text()).not.toContain('Losing a zone');
    expect(text()).toContain('When a link between tiers comes and goes');
    expect(text()).toMatch(/\d+(\.\d)?% of requests fail/);
  });

  it('copies the design as Markdown, and offers Terraform only for AWS', async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (t: string) => (written.push(t), Promise.resolve()) },
    });
    mount({ topology: topo('multi-az') });
    await act(async () => button('Work it out')!.click());
    await until(() => document.querySelector('.cp-result') !== null);
    expect(button('Copy Terraform')).toBeUndefined();
    await act(async () => button('Copy as Markdown')!.click());
    expect(written[0]).toContain('## How much it can bear');
    expect(written[0]).toContain('Availability zone a down');
    await act(async () => button('Price it on AWS')!.click());
    await until(() => button('Copy Terraform') !== undefined);
    await act(async () => button('Copy Terraform')!.click());
    expect(written[1]).toContain('resource "aws_instance"');
    expect(written[1]).toContain('Not a deployable module');
    // the Markdown now carries the cost
    await act(async () => button('Copy as Markdown')!.click());
    expect(written[2]).toContain('## What it costs on AWS');
  });

  it('names what gives out first, tries more of it, and writes both into the Markdown', async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (t: string) => (written.push(t), Promise.resolve()) },
    });
    mount({ topology: topo('single-server') });
    await act(async () => button('Work it out')!.click());
    await until(() => document.querySelector('.cp-result') !== null);
    expect(text()).toContain('What more of it buys');
    await act(async () => button('Copy as Markdown')!.click());
    expect(written[0]).toContain('## What gives out first');
    expect(written[0]).toContain('Not tried');
    await act(async () => button('Try it: 1 instance to 2')!.click());
    await until(() => /it takes [\d,]+ rps where it took/.test(text()));
    await until(() => button('Copy as Markdown') !== undefined);
    await act(async () => button('Copy as Markdown')!.click());
    expect(written[1]).toContain('### What more of');
    expect(written[1]).toMatch(/the most it takes goes from [\d,]+ rps to [\d,]+ rps/);
    expect(written[1]).not.toContain('Not tried');
  });

  it('says what more of the part costs a month, once a cloud is chosen', async () => {
    mount({ topology: topo('single-server') });
    await act(async () => button('Work it out')!.click());
    await until(() => document.querySelector('.cp-result') !== null);
    await act(async () => button('Price it on AWS')!.click());
    await until(() => button('Try it: 1 instance to 2') !== undefined);
    await act(async () => button('Try it: 1 instance to 2')!.click());
    await until(() => /It adds \$[\d,.]+ a month at the load offered now/.test(text()));
    expect(text()).toMatch(/for each extra 1,000 rps/);
  });

  it('pins a result and compares the next one with it', async () => {
    mount({ topology: topo('multi-az') });
    await act(async () => button('Work it out')!.click());
    await until(() => document.querySelector('.cp-result') !== null);
    await act(async () => button('Price it on AWS')!.click());
    await until(() => button('Pin this to compare') !== undefined);
    await act(async () => button('Pin this to compare')!.click());
    expect(document.querySelector('.cp-compare')).not.toBeNull();
    expect(text()).toContain('Cost a month');
    expect(text()).toContain('same');
  });
});
