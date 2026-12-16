import { describe, expect, it } from 'vitest';
import { AZURE } from './azure';
import { shortNameFor } from './lookup';

/**
 * The Azure vendor file carries names, notes and monitoring names that were
 * read from Microsoft's documentation. These pin what is claimed, so a note
 * cannot quietly lose the number or the caveat it was written with.
 */

describe('what the vendor maps', () => {
  it('names the three kinds that were missing, with their documented behaviour', () => {
    expect(AZURE.kinds.autoscaler?.product).toContain('Scale Sets');
    expect(AZURE.kinds.autoscaler?.note).toContain('cooldown');
    expect(AZURE.kinds.autoscaler?.note).toContain('does not fail over between zones');
    expect(AZURE.kinds.region?.product).toContain('Traffic Manager');
    expect(AZURE.kinds.region?.note).toContain('under 30 seconds');
    expect(AZURE.kinds.region?.note).toContain('asynchronous');
    expect(AZURE.kinds.retryqueue?.product).toBe('Azure Service Bus dead-letter queue');
    expect(AZURE.kinds.retryqueue?.note).toContain('10 by default');
    expect(AZURE.kinds.retryqueue?.note).toContain('visibility timeout');
  });

  it('gives a short name without the Azure prefix', () => {
    expect(shortNameFor('service', AZURE)).toBe('Virtual Machines');
    expect(shortNameFor('db', AZURE)).toBe('SQL Database');
    expect(shortNameFor('queue', AZURE)).toBe('Service Bus queues');
  });
});

describe('other products offered for a box', () => {
  it('lists Application Gateway beside the balancer and Cosmos DB beside the database', () => {
    expect(AZURE.kinds.lb?.alsoSold?.[0]?.product).toBe('Azure Application Gateway');
    expect(AZURE.kinds.lb?.alsoSold?.[0]?.note).toContain('HealthyHostCount');
    expect(AZURE.kinds.db?.alsoSold?.[0]?.product).toBe('Azure Cosmos DB');
    expect(AZURE.kinds.db?.alsoSold?.[0]?.note).toContain('429');
  });
});

describe('monitoring names', () => {
  const withMetrics = Object.entries(AZURE.kinds).filter(([, m]) => m.metrics);

  it('are given for the kinds whose names were read from documentation', () => {
    expect(withMetrics.map(([k]) => k).sort()).toEqual(
      ['cache', 'db', 'lambda', 'lb'].sort(),
    );
  });

  it('each carry an Azure resource type, a Microsoft Learn page and a reading', () => {
    for (const [kind, m] of withMetrics) {
      const x = m.metrics!;
      expect(x.namespace, `${kind} namespace`).toMatch(/^Microsoft\./);
      expect(x.source, `${kind} source`).toMatch(/^https:\/\/learn\.microsoft\.com\//);
      for (const n of x.names) {
        expect(n.reading.length, `${kind} ${n.name}`).toBeGreaterThan(20);
        expect(n.reading.includes('—'), `${kind} ${n.name} dash`).toBe(false);
      }
    }
  });

  it('say where a name and the simulator reading differ', () => {
    const cpu = AZURE.kinds.db?.metrics?.names.find((n) => n.name === 'cpu_percent');
    expect(cpu?.reading).toContain('not CPU');
    const conn = AZURE.kinds.db?.metrics?.names.find(
      (n) => n.name === 'connection_successful',
    );
    expect(conn?.reading).toContain('not connections held open');
  });
});

describe('billing', () => {
  it('prices Cosmos DB by request unit, reads at the two points Microsoft documents', () => {
    expect(AZURE.kinds.shard?.requests).toBeUndefined();
    const read = AZURE.kinds.shard?.charges?.find(
      (c) => c.label === 'Read request units',
    );
    // A point read is 1 unit at 1 KB and 10 at 100 KB: one unit for each 10 KB, at least one.
    expect(read).toMatchObject({ meter: 'perMillion', perMillion: 0.25, unitKb: 10 });
    const write = AZURE.kinds.shard?.charges?.find(
      (c) => c.label === 'Write request units',
    );
    expect(write).toMatchObject({ perMillion: 0.25 * 5.5 });
    expect(write?.note).toContain('floor');
  });

  it('prices Front Door by a base fee, data out and requests', () => {
    const m = AZURE.kinds.cdn?.charges?.map((c) => c.meter).sort();
    expect(m).toEqual(['month', 'perGb', 'perMillion']);
  });
});
