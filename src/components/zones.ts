import { isSection, type Section } from '../sim/annotations';
import type { Engine } from '../sim/engine';
import type { SimNode, Topology } from '../sim/types';
import { NODE_H, NODE_W } from './nodeBox';

/**
 * Availability zones are sections. A section already groups whatever sits
 * inside its bounds, with no bookkeeping, so a zone needs no new field on a
 * node and no change to the share format: a section labelled "AZ a" is a
 * zone, and "fail this zone" is a crash on every node inside it.
 */

/** A node belongs to a section when its centre is inside the section. */
export function nodesInSection(nodes: readonly SimNode[], section: Section): SimNode[] {
  return nodes.filter((n) => {
    const cx = n.x + NODE_W / 2;
    const cy = n.y + NODE_H / 2;
    return (
      cx >= section.x &&
      cx <= section.x + section.width &&
      cy >= section.y &&
      cy <= section.y + section.height
    );
  });
}

export function sectionsOf(topology: Topology): Section[] {
  return (topology.annotations ?? []).filter(isSection);
}

/** What a zone needs from whoever owns the faults: the engine, or the UI's undoable wrapper. */
export interface ZoneFaults {
  isCrashed(nodeId: string): boolean;
  crash(nodeId: string): void;
  restore(nodeId: string): void;
}

/** Adapt an engine directly, for tests and callers with no undo history. */
export function engineZoneFaults(
  engine: Pick<Engine, 'recordFailure' | 'recordClearFailure' | 'isCrashed'>,
): ZoneFaults {
  return {
    isCrashed: (id) => engine.isCrashed(id),
    crash: (id) => void engine.recordFailure(id, 'crash'),
    restore: (id) => void engine.recordClearFailure(id),
  };
}

/** A client is the traffic, not a machine in a zone. */
const inZone = (nodes: readonly SimNode[], section: Section) =>
  nodesInSection(nodes, section).filter((n) => n.kind !== 'client');

/**
 * Take a whole zone down: crash every node inside it that is not already
 * down. Returns the ids it crashed.
 */
export function failZone(
  faults: ZoneFaults,
  nodes: readonly SimNode[],
  section: Section,
): string[] {
  const hit: string[] = [];
  for (const n of inZone(nodes, section)) {
    if (faults.isCrashed(n.id)) continue;
    faults.crash(n.id);
    hit.push(n.id);
  }
  return hit;
}

/** Bring back every node inside the zone that is currently crashed. */
export function healZone(
  faults: ZoneFaults,
  nodes: readonly SimNode[],
  section: Section,
): string[] {
  const back: string[] = [];
  for (const n of inZone(nodes, section)) {
    if (!faults.isCrashed(n.id)) continue;
    faults.restore(n.id);
    back.push(n.id);
  }
  return back;
}

/** Is any node of the zone down right now? */
export function zoneIsDown(
  faults: Pick<ZoneFaults, 'isCrashed'>,
  nodes: readonly SimNode[],
  section: Section,
): boolean {
  return inZone(nodes, section).some((n) => faults.isCrashed(n.id));
}
