import { describe, expect, it } from 'vitest';
import { AURORA_CLUSTER, AWS, DYNAMODB_PARTITION_LIMITS } from './aws';

/**
 * The DynamoDB and Aurora wording quotes AWS figures. Keeping each number in
 * one cited constant and asserting the note still says it stops the text and
 * the source from drifting apart, which is how a cited figure turns into an
 * uncited one.
 */

describe('DynamoDB on the sharded store', () => {
  const shard = AWS.kinds.shard;

  it('names DynamoDB, with RDS or Aurora as the alternative', () => {
    expect(shard?.product).toBe('Amazon DynamoDB');
    expect(shard?.alsoSold?.map((a) => a.product).join(' ')).toContain('Aurora');
  });

  it('quotes the published per-partition ceiling', () => {
    const note = shard?.note ?? '';
    expect(note).toContain(
      DYNAMODB_PARTITION_LIMITS.readUnitsPerSecond.toLocaleString('en-US'),
    );
    expect(note).toContain(
      DYNAMODB_PARTITION_LIMITS.writeUnitsPerSecond.toLocaleString('en-US'),
    );
  });

  it('says what it does not model', () => {
    expect(shard?.note).toContain('not modelled');
  });
});

describe('Aurora beside RDS', () => {
  const db = AWS.kinds.db;
  const aurora = db?.alsoSold?.find((a) => a.product === 'Amazon Aurora');

  it('is offered as an alternative on the database, not as the default', () => {
    expect(db?.product).toBe('Amazon RDS');
    expect(aurora).toBeDefined();
  });

  it('quotes the published cluster shape', () => {
    const note = aurora?.note ?? '';
    expect(note).toContain('six ways');
    expect(note).toContain('three Availability Zones');
    expect(note).toContain(`${AURORA_CLUSTER.maxReplicas}`);
    expect(note).toContain(`${AURORA_CLUSTER.typicalFailoverSeconds} seconds`);
  });

  it('is explicit that the sizes and prices are RDS', () => {
    expect(aurora?.note).toContain('RDS, not Aurora');
  });

  it('has a replica alternative that says a replica does not take over here', () => {
    const rep = AWS.kinds.replica?.alsoSold?.[0];
    expect(rep?.product).toBe('Amazon Aurora replica');
    expect(rep?.note).toContain('does not take over');
  });
});

describe('cited constants', () => {
  it('carry an https source', () => {
    expect(DYNAMODB_PARTITION_LIMITS.source).toMatch(
      /^https:\/\/docs\.aws\.amazon\.com\//,
    );
    expect(AURORA_CLUSTER.source).toMatch(/^https:\/\/aws\.amazon\.com\//);
  });
});

describe('alternatives in general', () => {
  it('each has a product and a note, and uses no em dashes', () => {
    for (const [kind, mapping] of Object.entries(AWS.kinds)) {
      for (const a of mapping.alsoSold ?? []) {
        expect(a.product.length, `${kind} product`).toBeGreaterThan(0);
        expect(a.note.length, `${kind} note`).toBeGreaterThan(40);
        expect(a.note.includes('—'), `${kind} note dash`).toBe(false);
      }
    }
  });
});
