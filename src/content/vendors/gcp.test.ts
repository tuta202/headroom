import { describe, expect, it } from 'vitest';
import { GCP } from './gcp';
import { shortNameFor } from './lookup';

/**
 * The Google Cloud vendor file carries names, notes and monitoring names that
 * were read from Google's documentation. These pin what is claimed, so a note
 * cannot quietly lose the number or the caveat it was written with.
 */

describe('what the vendor maps', () => {
  it('names the three kinds that were missing, with their documented behaviour', () => {
    expect(GCP.kinds.autoscaler?.product).toContain('managed instance group');
    expect(GCP.kinds.autoscaler?.note).toContain('60 seconds');
    expect(GCP.kinds.autoscaler?.note).toContain('600 seconds');
    expect(GCP.kinds.region?.note).toContain('about 60 seconds');
    expect(GCP.kinds.region?.note).toContain('only failover is modelled');
    expect(GCP.kinds.retryqueue?.product).toBe('Pub/Sub dead-letter topic');
    expect(GCP.kinds.retryqueue?.note).toContain('5 by default');
    expect(GCP.kinds.retryqueue?.note).toContain('acknowledgement deadline');
  });

  it('gives a short name where the product name is long', () => {
    expect(shortNameFor('cache', GCP)).toBe('Memorystore');
    expect(shortNameFor('streambroker', GCP)).toBe('Managed Kafka');
    expect(shortNameFor('db', GCP)).toBe('Cloud SQL');
  });
});

describe('other products offered for a box', () => {
  const names = (k: keyof typeof GCP.kinds) =>
    (GCP.kinds[k]?.alsoSold ?? []).map((a) => a.product).join(' | ');

  it('lists the container, serverless and database alternatives', () => {
    expect(names('service')).toContain('Cloud Run');
    expect(names('service')).toContain('GKE Autopilot');
    expect(names('db')).toContain('AlloyDB');
    expect(names('db')).toContain('Firestore');
    expect(names('db')).toContain('BigQuery');
    expect(names('lb')).toContain('Network load balancers');
  });

  it('each has a product and a note, and uses no em dashes', () => {
    for (const [kind, m] of Object.entries(GCP.kinds)) {
      for (const a of m.alsoSold ?? []) {
        expect(a.note.length, `${kind} ${a.product}`).toBeGreaterThan(30);
        expect(a.note.includes('—'), `${kind} ${a.product} dash`).toBe(false);
      }
    }
  });
});

describe('monitoring names', () => {
  const withMetrics = Object.entries(GCP.kinds).filter(([, m]) => m.metrics);

  it('are given for the kinds whose names were read from documentation', () => {
    expect(withMetrics.map(([k]) => k).sort()).toEqual(
      [
        'cache',
        'db',
        'lb',
        'pubsub',
        'replica',
        'retryqueue',
        'service',
        'websocket',
      ].sort(),
    );
  });

  it('each carry a googleapis.com namespace, a Google documentation page and a reading', () => {
    for (const [kind, m] of withMetrics) {
      const x = m.metrics!;
      expect(x.namespace, `${kind} namespace`).toMatch(/\.googleapis\.com$/);
      expect(x.source, `${kind} source`).toMatch(
        /^https:\/\/docs\.cloud\.google\.com\//,
      );
      for (const n of x.names) {
        expect(n.reading.length, `${kind} ${n.name}`).toBeGreaterThan(20);
        expect(n.reading.includes('—'), `${kind} ${n.name} dash`).toBe(false);
      }
    }
  });

  it('use the regional Pub/Sub metrics Google recommends, not the superseded global ones', () => {
    const names = GCP.kinds.pubsub?.metrics?.names.map((n) => n.name) ?? [];
    expect(names).toContain('subscription/num_unacked_messages_by_region');
    expect(names).toContain('subscription/oldest_unacked_message_age_by_region');
    expect(names).not.toContain('subscription/num_undelivered_messages');
  });

  it('say where a name and the simulator reading differ', () => {
    const cpu = GCP.kinds.db?.metrics?.names.find(
      (n) => n.name === 'database/cpu/utilization',
    );
    expect(cpu?.reading).toContain('not CPU');
  });
});

describe('billing', () => {
  it('prices Pub/Sub by the data it carries, as a floor, not by request', () => {
    expect(GCP.kinds.pubsub?.requests).toBeUndefined();
    const line = GCP.kinds.pubsub?.charges?.find((c) => c.meter === 'perGb');
    expect(line).toMatchObject({ of: 'served', perGb: 40 / 1024 });
    expect(line?.note).toContain('floor');
  });

  it('prices Cloud Run functions by running time and by request', () => {
    const lambda = GCP.kinds.lambda!;
    expect(lambda.sizes?.map((s) => s.name)).toContain(lambda.defaultSize);
    expect(lambda.charges?.map((c) => c.meter).sort()).toEqual(['busy', 'perMillion']);
  });
});
