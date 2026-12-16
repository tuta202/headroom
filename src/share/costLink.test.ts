// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decodeTopology, encodeTopology } from '../share';
import { packTopology, unpackTopology } from './wire';
import {
  currentCostInputs,
  resetAssumptions,
  setAssumption,
  setNodeAssumption,
} from '../content/vendors/assumptions';
import { PRESETS } from '../sim/presets';
import type { Topology } from '../sim/types';

/**
 * The figures a cost is told travel with the share link: kept per part, applied
 * on the far side, and never a reason a link that carries none changes.
 */

/** The id the far side gives the part that is `id` here: ids do not travel, positions do. */
const idAfter = (from: Topology, to: Topology, id: string): string =>
  to.nodes[from.nodes.findIndex((n) => n.id === id)]!.id;

const design = (): Topology =>
  structuredClone(PRESETS.find((p) => p.id === 'multi-az')!.topology);

beforeEach(() => {
  localStorage.clear();
  resetAssumptions();
});
afterEach(() => resetAssumptions());

describe('cost figures on the wire', () => {
  it('round trip: the shared figures and each part', () => {
    const t = design();
    t.cost = {
      assume: { payloadKb: 250, readShare: 0.25 },
      nodes: { 'server-a': { storedGb: 12.5 }, db: { payloadKb: 3, jobMinutes: 9 } },
    };
    const back = unpackTopology(packTopology(t))!;
    expect(back.cost).toEqual({
      assume: t.cost.assume,
      nodes: {
        [idAfter(t, back, 'server-a')]: { storedGb: 12.5 },
        [idAfter(t, back, 'db')]: { payloadKb: 3, jobMinutes: 9 },
      },
    });
  });

  it('adds nothing for a design that carries none: the bytes are what they were', () => {
    const plain = design();
    const withEmpty = { ...design(), cost: {} };
    expect(Array.from(packTopology(withEmpty))).toEqual(
      Array.from(packTopology(plain)),
    );
    expect(unpackTopology(packTopology(plain))!.cost).toBeUndefined();
  });

  it('leaves out a part the design does not hold', () => {
    const t = design();
    t.cost = { nodes: { ghost: { payloadKb: 9 }, db: { payloadKb: 9 } } };
    const back = unpackTopology(packTopology(t))!;
    expect(back.cost).toEqual({
      nodes: { [idAfter(t, back, 'db')]: { payloadKb: 9 } },
    });
  });

  it('rejects a mask naming a figure that does not exist', () => {
    const t = design();
    t.cost = { assume: { payloadKb: 10 } };
    const bytes = packTopology(t);
    // The mask byte is the first after the tail header; set a bit past the keys.
    const tampered = Uint8Array.from(bytes);
    const i = findCostMask(bytes);
    tampered[i] = 0b1111_1111;
    expect(unpackTopology(tampered)).toBeNull();
  });
});

/** Index of the shared-figures mask: the byte just after the tail header (4). */
function findCostMask(bytes: Uint8Array): number {
  for (let i = bytes.length - 1; i > 0; i--) if (bytes[i - 1] === 4) return i;
  throw new Error('no cost tail');
}

describe('cost figures in a share link', () => {
  it('carry what the reader has set, and come out the other side', async () => {
    setAssumption('payloadKb', 300);
    setNodeAssumption('db', 'storedGb', 2000);
    const hash = await encodeTopology(design());
    resetAssumptions();
    const result = await decodeTopology(`#${hash}`);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.topology.cost).toEqual({
      assume: { payloadKb: 300 },
      nodes: { [idAfter(design(), result.topology, 'db')]: { storedGb: 2000 } },
    });
  });

  it('leave a link byte for byte what it was when nothing is set', async () => {
    const before = await encodeTopology(design());
    setAssumption('payloadKb', 300);
    resetAssumptions();
    expect(await encodeTopology(design())).toBe(before);
    expect(currentCostInputs()).toBeUndefined();
  });

  it('keep only the parts the shared design holds', async () => {
    setNodeAssumption('some-other-design', 'storedGb', 1);
    setAssumption('readShare', 0.5);
    const result = await decodeTopology(`#${await encodeTopology(design())}`);
    expect(result.status === 'ok' && result.topology.cost).toEqual({
      assume: { readShare: 0.5 },
    });
  });
});
