import { describe, expect, it } from 'vitest';
import { AWS } from '../content/vendors/aws';
import { GCP } from '../content/vendors/gcp';
import { DEFAULT_ASSUMPTIONS } from '../content/vendors/assumptions';
import { internetFacing } from '../content/vendors/cost';
import { defaultConfig, PRESETS } from '../sim/presets';
import type { NodeKind, SimNode, Topology } from '../sim/types';
import { capacityReport, type CapacityReport } from './capacity';
import { priceDesign, summarise } from './capacityCost';
import { designMarkdown } from './exportDesign';
import { TERRAFORM_KINDS, designTerraform } from './exportTerraform';

const topo = (id: string): Topology =>
  structuredClone(PRESETS.find((p) => p.id === id)!.topology);

function reportOf(t: Topology): CapacityReport {
  const gen = capacityReport(t, undefined, { warmupS: 5, windowS: 10, rounds: 2 });
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}

const node = (kind: NodeKind, label: string, id = label): SimNode => ({
  id,
  kind,
  label,
  x: 0,
  y: 0,
  config: defaultConfig(kind),
});

describe('the design as Markdown', () => {
  it('writes the design alone when nothing else has been worked out', () => {
    const md = designMarkdown({
      topology: topo('single-server'),
      vendor: null,
      report: null,
      cost: null,
      summary: null,
      estimated: [],
      assumptions: DEFAULT_ASSUMPTIONS,
      generatedOn: '2026-12-18',
      title: 'Checkout',
    });
    expect(md).toContain('# Checkout');
    expect(md).toContain('Made with Headroom on 2026-12-18');
    expect(md).toContain('## The design');
    expect(md).toContain('Connections:');
    expect(md).toContain('## Where the model stops');
    expect(md).not.toContain('## How much it can bear');
    expect(md).not.toContain('## What it costs');
    expect(md).not.toMatch(/undefined|NaN/);
  });

  it('carries capacity, every loss case and the cost for a priced design', () => {
    const t = topo('multi-az');
    const report = reportOf(t);
    const priced = priceDesign(t.nodes, AWS, () => null, report.servedAtOffered, {
      busy: report.busyAtOffered,
      internet: internetFacing(t.nodes, t.edges),
    });
    const summary = summarise('now', report, priced);
    const md = designMarkdown({
      topology: t,
      vendor: AWS,
      report,
      cost: priced.cost,
      summary,
      estimated: priced.estimated,
      assumptions: DEFAULT_ASSUMPTIONS,
      generatedOn: '2026-12-18',
    });
    expect(md).toContain('## How much it can bear');
    expect(md).toContain('Everything up');
    expect(md).toContain('Availability zone a down');
    expect(md).toContain('slower');
    expect(md).toContain('## What it costs on AWS');
    expect(md).toContain('a month**');
    expect(md).toContain('Assumed, not simulated');
    expect(md).toContain('In'); // zones named in the table
    expect(md).not.toMatch(/undefined|NaN/);
    // every table row has as many cells as its header
    for (const block of md.split('\n\n')) {
      const rows = block.split('\n').filter((l) => l.startsWith('|'));
      if (rows.length < 2) continue;
      const cells = (l: string) => l.replace(/\\\|/g, '').split('|').length;
      for (const r of rows) expect(cells(r)).toBe(cells(rows[0]!));
    }
  });

  it('names a region lost and a link that comes and goes', () => {
    const t = topo('multi-region');
    const report = reportOf(t);
    const md = designMarkdown({
      topology: t,
      vendor: null,
      report,
      cost: null,
      summary: null,
      estimated: [],
      assumptions: DEFAULT_ASSUMPTIONS,
      generatedOn: '2026-12-18',
    });
    expect(md).toContain('region, taking traffic (lost)');
    expect(md).toContain('down 1 s in every 10 s');
    expect(md).toContain('Meets the objective');
  });

  it('cannot be broken by a name with a pipe or a line break', () => {
    const t: Topology = {
      nodes: [node('service', 'a | b\nc'), node('db', 'd')],
      edges: [],
    };
    const md = designMarkdown({
      topology: t,
      vendor: null,
      report: null,
      cost: null,
      summary: null,
      estimated: [],
      assumptions: DEFAULT_ASSUMPTIONS,
      generatedOn: '2026-12-18',
    });
    expect(md).toContain('a \\| b c');
  });

  it('puts the cloud name in the table for a cloud design', () => {
    const t = topo('single-server');
    const md = designMarkdown({
      topology: t,
      vendor: GCP,
      report: null,
      cost: null,
      summary: null,
      estimated: [],
      assumptions: DEFAULT_ASSUMPTIONS,
      generatedOn: '2026-12-18',
    });
    expect(md).toContain('| Part | Kind | Google Cloud |');
  });
});

describe('the design as Terraform for AWS', () => {
  const sizeOf = (_node: SimNode): string | null => null;
  const text = (t: Topology, size = sizeOf) =>
    designTerraform({ topology: t, sizeOf: size, assumptions: DEFAULT_ASSUMPTIONS });

  it('writes one resource a part it knows, all different, and says what it left out', () => {
    for (const id of ['aws-three-tier', 'aws-serverless', 'aws-canary', 'multi-az']) {
      const t = topo(id);
      const tf = text(t);
      const addresses = [
        ...tf.matchAll(/^resource "([a-z_0-9]+)" "([a-z_0-9]+)"/gm),
      ].map((m) => `${m[1]}.${m[2]}`);
      expect(new Set(addresses).size, id).toBe(addresses.length);
      expect(addresses.length, id).toBeGreaterThan(0);
      // braces balance outside of strings and comments
      const code = tf
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('#'))
        .join('\n')
        .replace(/"(?:[^"\\]|\\.)*"/g, '""');
      expect(code.split('{').length, id).toBe(code.split('}').length);
      expect(tf, id).not.toMatch(/undefined|NaN/);
      // every variable that is used is declared, and none that is not
      const noComments = tf
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('#'))
        .join('\n');
      const used = new Set(
        [...noComments.matchAll(/var\.([a-z_]+)/g)].map((m) => m[1]),
      );
      const declared = new Set(
        [...tf.matchAll(/^variable "([a-z_]+)"/gm)].map((m) => m[1]),
      );
      expect(declared, id).toEqual(used);
    }
  });

  it('sizes a server as it was priced, and counts the fleet', () => {
    const t: Topology = {
      nodes: [node('service', 'Web', 'w'), node('db', 'Orders', 'd')],
      edges: [],
    };
    t.nodes[0]!.config.instances = 3;
    const tf = text(t, (n) => (n.kind === 'service' ? 'm6i.large' : 'db.r6g.large'));
    expect(tf).toContain('count         = 3');
    expect(tf).toContain('instance_type = "m6i.large"');
    expect(tf).toContain('instance_class              = "db.r6g.large"');
    // copies of the largest size: the name says how many
    const copies = text(t, () => '4 x m6i.2xlarge');
    expect(copies).toContain('instance_type = "m6i.2xlarge"');
    expect(copies).toContain('count         = 4');
  });

  it('leaves out a part it has no product for, in a comment', () => {
    const t: Topology = {
      nodes: [node('ratelimiter', 'Limiter'), node('queue', 'Jobs')],
      edges: [],
    };
    const tf = text(t);
    expect(tf).toContain('aws_sqs_queue');
    expect(tf).toMatch(/#\s+- Limiter \(ratelimiter\)/);
    expect(TERRAFORM_KINDS).not.toContain('ratelimiter');
  });

  it('cannot be broken by a name with quotes, a dollar brace or a line break', () => {
    const t: Topology = {
      nodes: [
        node('queue', 'Q "x" ${var.y}\nz', 'q'),
        node('queue', 'Q "x" ${var.y}\nz', 'q2'),
      ],
      edges: [],
    };
    const tf = text(t);
    expect(tf).not.toMatch(/(?<!\$)\$\{var\.y\}/);
    expect(tf).toContain('$${var.y}');
    const addresses = [
      ...tf.matchAll(/^resource "aws_sqs_queue" "([a-z_0-9]+)"/gm),
    ].map((m) => m[1]);
    expect(new Set(addresses).size).toBe(2);
    // a name that starts with a digit is still a valid address
    const digit = text({ nodes: [node('queue', '9 lives', 'n')], edges: [] });
    expect(digit).toMatch(/resource "aws_sqs_queue" "p_9_lives"/);
  });

  it('keeps every name inside what AWS accepts, however long the label', () => {
    const long = 'A very long name for a part of the design that goes on and on and on';
    const t: Topology = {
      nodes: [
        node('lb', long, 'lb'),
        node('cache', `${'x'.repeat(39)} y`, 'c'),
        node('searchindex', 'DB', 's'),
        node('queue', long, 'q'),
      ],
      edges: [],
    };
    const tf = text(t);
    const lb =
      /name\s+= trimsuffix\(trimprefix\("\$\{substr\(var\.name_prefix, 0, (\d+)\)\}-([^"]*)", "-"\), "-"\)/.exec(
        tf,
      );
    expect(lb).not.toBeNull();
    expect(lb![2]!.length).toBeLessThanOrEqual(20);
    expect(Number(lb![1]) + 1 + lb![2]!.length).toBeLessThanOrEqual(32);
    expect(lb![2]).not.toMatch(/-$/);
    const cluster = /cluster_id\s+= "([^"]*)"/.exec(tf)![1]!;
    expect(cluster.length).toBeLessThanOrEqual(40);
    expect(cluster).not.toMatch(/^-|-$/);
    const domain = /domain_name = "([^"]*)"/.exec(tf)![1]!;
    expect(domain.length).toBeGreaterThanOrEqual(3);
    expect(domain.length).toBeLessThanOrEqual(28);
  });

  it('keeps long labels that share a start from colliding, and pins the cache engine version', () => {
    const t: Topology = {
      nodes: [
        node('cache', `${'x'.repeat(45)} one`, 'c1'),
        node('cache', `${'x'.repeat(45)} two`, 'c2'),
      ],
      edges: [],
    };
    const tf = text(t);
    const ids = [...tf.matchAll(/cluster_id\s+= "([^"]*)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(tf).toContain('"7.2"');
  });

  it('carries the count of databases and caches, and the parameter group a cache needs', () => {
    const t: Topology = {
      nodes: [node('db', 'Orders', 'd'), node('cache', 'Hot', 'c')],
      edges: [],
    };
    t.nodes[0]!.config.instances = 3;
    t.nodes[1]!.config.instances = 2;
    const tf = text(t);
    expect(tf).toMatch(
      /aws_db_instance" "orders" \{\n  count\s+= 3\n  identifier\s+= "orders-\$\{count\.index\}"/,
    );
    expect(tf).toMatch(/count\s+= 2\n  cluster_id\s+= "hot-\$\{count\.index\}"/);
    expect(tf).toContain('parameter_group_name = "default.redis7"');
    const fn = text({ nodes: [node('lambda', 'Fn', 'f')], edges: [] });
    expect(fn).toContain('runtime       = "nodejs22.x"');
  });

  it('declares no variable it does not use, and no resource for a client', () => {
    const tf = text({
      nodes: [node('client', 'Users'), node('queue', 'Jobs')],
      edges: [],
    });
    expect(tf).not.toContain('variable "');
    expect(tf).not.toContain('Users');
  });
});
