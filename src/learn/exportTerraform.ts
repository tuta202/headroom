import { fleetSize } from '../content/vendors/cost';
import type { Assumptions } from '../content/vendors/assumptions';
import type { NodeKind, SimNode, Topology } from '../sim/types';

/* ==========================================================================
   A sketch of the design in Terraform, for AWS.

   NOT A DEPLOYABLE MODULE. The simulator knows how many slots a part has and
   how long a request takes, not which subnet, which security group or which
   password policy. What it can honestly say is "this design is these AWS
   products, at these sizes, this many of each", and that is what this writes:
   one resource per part, sized as it was priced, with everything the design
   does not say left as a variable for whoever applies it.

   It is checked for shape (balanced, one resource name each, only the
   products below). It has not been planned or applied against AWS, and a
   provider that changes an argument will break it. Parts with no product in
   the list are named in a comment, never guessed at.
   ========================================================================== */

export interface TerraformInput {
  topology: Topology;
  /** The size each part is priced at, by node id: `m6i.large`, or `2 x m6i.large` for copies of the largest. */
  sizeOf: (node: SimNode) => string | null;
  assumptions: Readonly<Assumptions>;
}

/** A name safe in a resource address and in the names AWS accepts: lower case, digits, hyphens. */
function slug(text: string, fallback: string): string {
  const s = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || fallback;
}

/** A string literal, escaped for HCL, with `${` kept from being read as an interpolation. */
function str(text: string): string {
  return JSON.stringify(text)
    .replace(/\$\{/g, () => '$${')
    .replace(/%\{/g, () => '%%{');
}

/** A name cut to `max` characters that still does not start or end with a hyphen. */
function cut(text: string, max: number): string {
  return text.slice(0, max).replace(/^-+|-+$/g, '');
}

/** Four characters from the whole text, so two names that are cut alike still differ. */
function tag4(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).padStart(4, '0').slice(-4);
}

/**
 * A name of at most `max` characters that is not shared by two parts: the text
 * itself when it fits, else its start and a short tag of all of it. `dashed` is
 * already different for every part, so the tag keeps cut names apart.
 */
function fit(text: string, max: number): string {
  if (text.length <= max) return cut(text, max);
  return `${cut(text, max - 5)}-${tag4(text)}`;
}

/** `2 x m6i.large` is two of the largest size: the size, and how many. */
function splitSize(name: string): { size: string; copies: number } {
  const m = /^(\d+) x (.+)$/.exec(name);
  return m ? { size: m[2]!, copies: Number(m[1]) } : { size: name, copies: 1 };
}

/** The kinds this knows how to write, for a caller that wants to say which it left out. */
export const TERRAFORM_KINDS: readonly NodeKind[] = [
  'lb',
  'service',
  'worker',
  'db',
  'cache',
  'queue',
  'pubsub',
  'objectstore',
  'cdn',
  'lambda',
  'apigateway',
  'shard',
  'streambroker',
  'searchindex',
];

interface Block {
  /** Variables this block reads, so only those are declared. */
  uses: Set<string>;
  text: string;
}

const VARIABLES: Record<string, string> = {
  name_prefix: `variable "name_prefix" {
  description = "Put in front of every name that must be unique in the account or the world."
  type        = string
}`,
  subnet_ids: `variable "subnet_ids" {
  description = "Subnets to put servers and load balancers in: one per zone the design uses."
  type        = list(string)
}`,
  ami_id: `variable "ami_id" {
  description = "The machine image every server starts from."
  type        = string
}`,
  origin_domain_name: `variable "origin_domain_name" {
  description = "Where CloudFront fetches from: the load balancer or bucket behind it."
  type        = string
}`,
  lambda_role_arn: `variable "lambda_role_arn" {
  description = "The role a function runs as."
  type        = string
}`,
  instance_type: `variable "instance_type" {
  description = "No size was chosen for a server in the design; pick one."
  type        = string
}`,
  lambda_zip: `variable "lambda_zip" {
  description = "The function's code, as a zip file."
  type        = string
}`,
};

/** The design as Terraform for AWS. */
export function designTerraform(input: TerraformInput): string {
  const { topology: t, assumptions } = input;
  const blocks: Block[] = [];
  const left: string[] = [];
  const used = new Set<string>();
  const taken = new Set<string>();

  /** A resource name no other part has. */
  const nameFor = (node: SimNode): { id: string; dashed: string } => {
    let base = slug(node.label, slug(node.kind, 'part')).replace(/-/g, '_');
    if (/^[0-9]/.test(base)) base = `p_${base}`;
    let id = base;
    for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
    taken.add(id);
    return { id, dashed: id.replace(/_/g, '-') };
  };

  for (const node of t.nodes) {
    if (node.kind === 'client' || node.kind === 'autoscaler') continue;
    const { id, dashed } = nameFor(node);
    const sized = input.sizeOf(node);
    const { size, copies } = sized ? splitSize(sized) : { size: '', copies: 1 };
    const fleet = Math.max(copies, fleetSize(node.kind, node.config));
    const uses = new Set<string>();
    const tag = `  tags = {
    Name = ${str(node.label.slice(0, 120))}
  }`;
    let text: string | null = null;

    switch (node.kind) {
      case 'service':
      case 'worker':
        uses.add('ami_id').add('subnet_ids');
        text = `resource "aws_instance" "${id}" {
  count         = ${fleet}
  ami           = var.ami_id
  instance_type = ${size ? str(size) : 'var.instance_type'}
  subnet_id     = var.subnet_ids[count.index % length(var.subnet_ids)]
${tag}
}`;
        if (!size) uses.add('instance_type');
        break;
      case 'lb':
        uses.add('subnet_ids').add('name_prefix');
        text = `resource "aws_lb" "${id}" {
  # A load balancer's name may be 32 characters at most, and may not end in a hyphen.
  name               = trimsuffix(trimprefix("\${substr(var.name_prefix, 0, ${31 - fit(dashed, 20).length})}-${fit(dashed, 20)}", "-"), "-")
  load_balancer_type = "application"
  subnets            = var.subnet_ids
${tag}
}`;
        break;
      case 'db':
        text = `resource "aws_db_instance" "${id}" {${fleet > 1 ? `\n  count                       = ${fleet}` : ''}
  identifier                  = ${fleet > 1 ? `"${fit(dashed, 50)}-\${count.index}"` : str(fit(dashed, 60) || 'database')}
  engine                      = "postgres"
  instance_class              = ${size ? str(size) : '"db.m6i.large"'}
  allocated_storage           = ${Math.max(20, Math.round(assumptions.storedGb))}
  username                    = "dbadmin"
  manage_master_user_password = true
  multi_az                    = false
  skip_final_snapshot         = true
${tag}
}`;
        break;
      case 'cache':
        text = `resource "aws_elasticache_cluster" "${id}" {${fleet > 1 ? `\n  count                = ${fleet}` : ''}
  cluster_id           = ${fleet > 1 ? `"${fit(dashed, 30)}-\${count.index}"` : str(fit(dashed, 40) || 'cache')}
  engine               = "redis"
  node_type            = ${size ? str(size) : '"cache.t4g.medium"'}
  num_cache_nodes      = 1
  engine_version       = "7.2"
  parameter_group_name = "default.redis7"
  port                 = 6379
${tag}
}`;
        break;
      case 'queue':
        text = `resource "aws_sqs_queue" "${id}" {
  name = ${str(dashed)}
${tag}
}`;
        break;
      case 'pubsub':
        text = `resource "aws_sns_topic" "${id}" {
  name = ${str(dashed)}
${tag}
}`;
        break;
      case 'objectstore':
        uses.add('name_prefix');
        text = `resource "aws_s3_bucket" "${id}" {
  bucket = "\${var.name_prefix}-${dashed}"
${tag}
}`;
        break;
      case 'cdn':
        uses.add('origin_domain_name');
        text = `resource "aws_cloudfront_distribution" "${id}" {
  enabled = true

  origin {
    domain_name = var.origin_domain_name
    origin_id   = "origin"

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  default_cache_behavior {
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "origin"
    viewer_protocol_policy = "redirect-to-https"
    # The managed CachingOptimized policy.
    cache_policy_id = "658327ea-f89d-4fab-a63d-7e88639e58f6"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
${tag}
}`;
        break;
      case 'lambda': {
        uses.add('lambda_role_arn').add('lambda_zip');
        const mb = Math.max(128, Math.round((memoryOf(sized) ?? 0.5) * 1024));
        text = `resource "aws_lambda_function" "${id}" {
  function_name = ${str(dashed)}
  role          = var.lambda_role_arn
  filename      = var.lambda_zip
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  memory_size   = ${mb}
${tag}
}`;
        break;
      }
      case 'apigateway':
        text = `resource "aws_apigatewayv2_api" "${id}" {
  name          = ${str(dashed)}
  protocol_type = "HTTP"
${tag}
}`;
        break;
      case 'shard':
        text = `resource "aws_dynamodb_table" "${id}" {
  name         = ${str(dashed)}
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"

  attribute {
    name = "pk"
    type = "S"
  }
${tag}
}`;
        break;
      case 'streambroker':
        text = `resource "aws_kinesis_stream" "${id}" {
  name        = ${str(dashed)}
  shard_count = ${Math.max(1, Math.floor(node.config.partitions ?? 1))}
${tag}
}`;
        break;
      case 'searchindex':
        text = `resource "aws_opensearch_domain" "${id}" {
  domain_name = ${str(fit(`${dashed}-search`, 28))}

  cluster_config {
    instance_type  = ${size ? str(size) : '"t3.medium.search"'}
    instance_count = ${fleet}
  }

  ebs_options {
    ebs_enabled = true
    volume_size = 10
  }
${tag}
}`;
        break;
      default:
        break;
    }

    if (text === null) {
      left.push(`${node.label} (${node.kind})`);
      taken.delete(id);
      continue;
    }
    for (const u of uses) used.add(u);
    blocks.push({ uses, text });
  }

  const out: string[] = [
    '# A sketch of the design in Terraform for AWS, made by Headroom.',
    '#',
    '# Not a deployable module. It names the AWS product for each part, at the size',
    '# the design was priced at, and as many servers, databases, caches and search',
    '# nodes as the design runs. Other parts are one resource each. Subnets,',
    '# security groups, roles, listeners, target groups and the wiring between parts',
    '# are not in the simulator, so they are not here. It has not been planned or',
    '# applied against AWS.',
    '',
    'terraform {',
    '  required_providers {',
    '    aws = {',
    '      source  = "hashicorp/aws"',
    '      version = "~> 5.0"',
    '    }',
    '  }',
    '}',
    '',
  ];
  for (const key of Object.keys(VARIABLES)) {
    if (used.has(key)) out.push(VARIABLES[key]!, '');
  }
  for (const b of blocks) out.push(b.text, '');
  if (left.length > 0) {
    out.push(
      '# Parts with no resource written here, because no single product stands for them:',
    );
    for (const l of left) out.push(`#   - ${l.replace(/\s+/g, ' ')}`);
    out.push('');
  }
  const names = new Map(t.nodes.map((n) => [n.id, n.label]));
  const wires = t.edges.filter((e) => !e.control);
  if (wires.length > 0) {
    out.push('# The connections in the design, which Terraform does not express here:');
    for (const e of wires) {
      out.push(
        `#   ${(names.get(e.from) ?? e.from).replace(/\s+/g, ' ')} -> ${(names.get(e.to) ?? e.to).replace(/\s+/g, ' ')}`,
      );
    }
    out.push('');
  }
  return out.join('\n');
}

/** A function's memory in GiB from a size name like `512 MB`, or null. */
function memoryOf(size: string | null): number | null {
  if (!size) return null;
  const m = /(\d+(?:\.\d+)?)\s*(MB|GB|GiB)/i.exec(size);
  if (!m) return null;
  const n = Number(m[1]);
  return /MB/i.test(m[2]!) ? n / 1024 : n;
}
