import type { GbTier, MillionTier, Vendor } from './types';

/* ------------------------------------------------------------------ *
 * AWS product names and published instance specs.
 *
 * WHAT THIS FILE IS.
 *
 * Published spec data, and nothing else. Every vCPU count, memory figure,
 * network string and price below was read from an AWS page or from the AWS
 * Price List API, and carries the URL it came from. Prices carry the date
 * they were read, because they change and a stale number that does not say
 * so is worse than no number.
 *
 * WHAT THIS FILE IS NOT.
 *
 * It is not the mapping from these specs to simulator behaviour. Nothing
 * here says how a vCPU count becomes `capacity` or `serviceMs`; that is a
 * model, it lives in `derive.ts`, and it is labelled as derived wherever it
 * is shown. See the header of `types.ts` for why the two are kept apart.
 *
 * ON MISSING FIELDS.
 *
 * Several fields a reader might expect are absent, deliberately. AGENTS.md
 * says a component with no meaningful value shows nothing rather than a
 * plausible-looking number, and that applies here first. The three gaps
 * worth knowing about:
 *
 * 1. `maxIops` is absent from every EC2 and RDS size. AWS does not publish
 *    max IOPS per instance class. It publishes it per EBS VOLUME TYPE and
 *    per storage size, and the instance class applies a separate ceiling on
 *    top. See RDS_STORAGE_IOPS below for the figures that ARE published,
 *    kept out of the size records because they do not belong to a size.
 *
 * 2. `maxConnections` is absent from every RDS size. AWS publishes a
 *    FORMULA, not a number: PostgreSQL is
 *    `LEAST({DBInstanceClassMemory/9531392}, 5000)`. `DBInstanceClassMemory`
 *    is not the instance's GiB figure, it is that minus an unpublished
 *    reservation for the OS and RDS processes, and the docs show the
 *    difference is real: for 8 GiB, the naive arithmetic gives 683 while
 *    the actual value is about 630. Computing it here would produce exactly
 *    the confident wrong number this project forbids.
 *
 * 3. `maxConnections` IS present on the ElastiCache sizes, because there
 *    AWS publishes a literal per-node-type default for `maxclients`, and it
 *    genuinely differs between node types.
 *
 * ON "UP TO".
 *
 * The `network` strings are copied verbatim and most of them begin "Up to".
 * That wording is load-bearing: it is a burst ceiling, not a sustained
 * rate. Smaller sizes hold a much lower baseline and burst above it only on
 * credit. AWS publishes the baseline separately in its network specs table
 * (m6i.large, for instance, is "0.781 / 12.5" baseline/burst Gbps), so a
 * reader who treats the "Up to 12.5" as a steady figure is off by about
 * sixteen times. The strings are kept as text so that ceiling cannot be
 * silently rounded into a promise.
 * ------------------------------------------------------------------ */

/** Every price in this file is on-demand, in this region. */
const REGION = 'us-east-1';

/**
 * The date the prices were read.
 *
 * All of them come from one pull of the AWS Price List API, so one date
 * covers the file. The API's own publication stamps were 2026-08-27 for
 * EC2, 2026-08-28 for RDS and 2026-08-21 for ElastiCache.
 */
const PRICED_ON = '2026-08-28';

/**
 * The AWS Price List API, which is where the prices and the vCPU, memory
 * and network strings for every size below came from.
 *
 * Preferred over the pricing pages because those render their tables in
 * JavaScript, so they cannot be quoted from directly, and because this is
 * the same data the console bills from. The `<service>` segment is
 * AmazonEC2, AmazonRDS or AmazonElastiCache.
 */
const PRICE_LIST_API =
  'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/us-east-1/index.json';
const PRICE_LIST_API_RDS =
  'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/us-east-1/index.json';
const PRICE_LIST_API_ELASTICACHE =
  'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonElastiCache/current/us-east-1/index.json';

/**
 * ElastiCache `maxclients` defaults, which vary by node type.
 *
 * Read from the engine parameter reference. This is the one per-size
 * connection ceiling AWS states as a literal number rather than a formula,
 * which is why the cache sizes below carry `maxConnections` and the RDS
 * sizes do not. It is documented as not modifiable.
 */
const ELASTICACHE_PARAMS =
  'https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/ParameterGroups.Engine.html';

/**
 * Published IOPS ceilings for RDS storage.
 *
 * Kept here rather than on any size record because IOPS is a property of
 * the STORAGE VOLUME and the engine, not of the instance class. The same
 * db.r6g.large gets 3,000 IOPS on a small gp3 volume or 256,000 on io2
 * Block Express. Putting a number on the size would attach it to the wrong
 * thing.
 *
 * Figures are for Db2, MariaDB, MySQL and PostgreSQL. Note the docs also
 * warn that the instance class applies its own ceiling on top: four 64,000
 * IOPS volumes on an instance capped at 40,000 deliver 40,000.
 */
export const RDS_STORAGE_IOPS = {
  /** Baseline on gp3 below the striping threshold, 20-399 GiB. */
  gp3BaselineIops: 3000,
  /** Baseline on gp3 at or above the striping threshold, 400+ GiB. */
  gp3StripedBaselineIops: 12000,
  /** Top of the provisionable gp3 range. */
  gp3MaxProvisionedIops: 64000,
  /** Top of the provisionable io2 Block Express range. */
  io2MaxProvisionedIops: 256000,
  source: 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_Storage.html',
} as const;

/**
 * The formula AWS publishes for the RDS connection limit, as text.
 *
 * Deliberately a string and not a computed number, for the reason in the
 * file header: the memory term is not the published GiB figure.
 */
export const RDS_MAX_CONNECTIONS_FORMULA = {
  postgresql: 'LEAST({DBInstanceClassMemory/9531392}, 5000)',
  mysql: '{DBInstanceClassMemory/12582880}',
  note: 'DBInstanceClassMemory is the instance memory minus an unpublished reservation for the OS and RDS processes, so this cannot be evaluated from the GiB column. AWS gives a worked example where the naive result is 683 and the real value is about 630.',
  source: 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_Limits.html',
} as const;

/**
 * DynamoDB's published per-partition ceiling.
 *
 * AWS states that one partition serves at most 3,000 read request units and
 * 1,000 write request units a second, and that the same ceiling holds for a
 * single hot item. Adaptive capacity moves spare throughput to a hot
 * partition and burst capacity keeps up to five minutes of unused throughput,
 * but neither lifts the ceiling. The simulator's shard is a partition with a
 * fixed slot count, so it is stricter than this: a real table rides out a hot
 * key for longer before the ceiling is reached.
 */
export const DYNAMODB_PARTITION_LIMITS = {
  readUnitsPerSecond: 3000,
  writeUnitsPerSecond: 1000,
  burstSeconds: 300,
  source:
    'https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/burst-adaptive-capacity.html',
} as const;

/**
 * Aurora's published shape, from the Aurora FAQ and its availability page.
 *
 * Data is kept in a cluster volume copied six ways across three Availability
 * Zones. A cluster takes one to 15 replicas, which read that same volume.
 * AWS gives failover as typically within 30 seconds, and replica lag in the
 * tens of milliseconds. All three are AWS's wording for typical behaviour,
 * not guarantees.
 */
export const AURORA_CLUSTER = {
  copies: 6,
  availabilityZones: 3,
  maxReplicas: 15,
  typicalFailoverSeconds: 30,
  source: 'https://aws.amazon.com/rds/aurora/faqs/',
} as const;

/**
 * Per-request prices, read from the AWS Price List API on the date it
 * published them (2026-12-10 for all five files below), US East (N. Virginia),
 * first tier, free tiers not applied. One file per service: the offer code is
 * not always the product name (SQS is `AWSQueueService`).
 */
const REQUESTS_PRICED_ON = '2026-12-10';
const priceList = (offer: string) =>
  `https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/${offer}/current/us-east-1/index.json`;
const PRICE_LAMBDA = priceList('AWSLambda');
const PRICE_API_GATEWAY = priceList('AmazonApiGateway');
const PRICE_SNS = priceList('AmazonSNS');
const PRICE_SQS = priceList('AWSQueueService');

/**
 * The bill lines beyond a size or a flat per-request rate, from the same Price
 * List API, US East (N. Virginia), first tier, free tiers not applied. Each
 * carries the date its own file was published, because the files are not
 * published together.
 */
const CHARGES_SRC = {
  lambda: ['2026-12-10', priceList('AWSLambda')],
  elb: ['2026-12-10', priceList('AWSELB')],
  s3: ['2026-12-14', priceList('AmazonS3')],
  cloudfront: [
    '2026-10-19',
    'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudFront/current/index.json',
  ],
  kinesis: ['2026-12-10', priceList('AmazonKinesis')],
  dynamodb: ['2026-12-10', priceList('AmazonDynamoDB')],
  waf: ['2026-12-03', priceList('awswaf')],
  es: ['2026-12-10', priceList('AmazonES')],
  mediaconvert: ['2026-12-11', priceList('AWSElementalMediaConvert')],
  datatransfer: ['2026-12-10', priceList('AWSDataTransfer')],
  route53: [
    '2026-12-10',
    'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRoute53/current/index.json',
  ],
} as const;
/**
 * Prices that fall with the month's volume, as each Price List API publishes
 * them (read 2026-12-17). Steps are over the month's total across every part
 * that has the line. A product that is flat at every volume has none.
 */
/** CloudFront data transfer out to the internet from the United States (AmazonCloudFront, published 2026-10-19). */
const CLOUDFRONT_OUT_TIERS: readonly GbTier[] = [
  { upToGb: 10_240, perGb: 0.085 },
  { upToGb: 51_200, perGb: 0.08 },
  { upToGb: 153_600, perGb: 0.06 },
  { upToGb: 512_000, perGb: 0.04 },
  { upToGb: 1_048_576, perGb: 0.03 },
  { upToGb: 5_242_880, perGb: 0.025 },
  { perGb: 0.02 },
];
/** S3 Standard storage, US East (AmazonS3, published 2026-12-14). */
const S3_STORAGE_TIERS: readonly GbTier[] = [
  { upToGb: 51_200, perGb: 0.023 },
  { upToGb: 512_000, perGb: 0.022 },
  { perGb: 0.021 },
];
/** DynamoDB Standard storage, US East: the first 25 GB are free (AmazonDynamoDB). */
const DYNAMODB_STORAGE_TIERS: readonly GbTier[] = [
  { upToGb: 25, perGb: 0 },
  { perGb: 0.25 },
];
/** SQS standard queue requests, US East (AWSQueueService, published 2026-12-10). */
const SQS_STANDARD_TIERS: readonly MillionTier[] = [
  { upToMillion: 100_000, perMillion: 0.4 },
  { upToMillion: 200_000, perMillion: 0.3 },
  { perMillion: 0.24 },
];
/** SNS publish requests, US East: the first million a month are free (AmazonSNS, published 2026-12-15). */
const SNS_REQUEST_TIERS: readonly MillionTier[] = [
  { upToMillion: 1, perMillion: 0 },
  { perMillion: 0.5 },
];
/** API Gateway HTTP API requests, US East (AmazonApiGateway). */
const APIGW_HTTP_TIERS: readonly MillionTier[] = [
  { upToMillion: 300, perMillion: 1 },
  { perMillion: 0.9 },
];
/** API Gateway WebSocket messages, US East (AmazonApiGateway). */
const APIGW_WEBSOCKET_TIERS: readonly MillionTier[] = [
  { upToMillion: 1_000, perMillion: 1 },
  { perMillion: 0.8 },
];
/** Route 53 standard DNS queries (AmazonRoute53, published 2026-12-10). */
const ROUTE53_QUERY_TIERS: readonly MillionTier[] = [
  { upToMillion: 1_000, perMillion: 0.4 },
  { perMillion: 0.2 },
];

/**
 * Data transfer out to the internet from US East (N. Virginia), as the Price
 * List API for AWSDataTransfer publishes it (published 2026-12-16): steps over
 * the month's total, across every part. The 100 GB a month free allowance is not
 * in that list and is not applied.
 */
const INTERNET_OUT_TIERS: readonly GbTier[] = [
  { upToGb: 10_240, perGb: 0.09 },
  { upToGb: 51_200, perGb: 0.085 },
  { upToGb: 153_600, perGb: 0.07 },
  { perGb: 0.05 },
];

const at = (k: keyof typeof CHARGES_SRC) => ({
  pricedOn: CHARGES_SRC[k][0],
  source: CHARGES_SRC[k][1],
});

export const AWS: Vendor = {
  id: 'aws',
  label: 'AWS',
  region: REGION,
  kinds: {
    client: {
      product: 'Client',
      note: 'Not an AWS product. Traffic originates outside the account, so there is nothing to name here.',
    },

    lb: {
      product: 'Elastic Load Balancing (Application Load Balancer)',
      short: 'Application Load Balancer',
      egress: {
        label: 'Data transfer out to the internet',
        perGb: 0.09,
        tiers: INTERNET_OUT_TIERS,
        note: 'From US East, in steps over the month: $0.09 a GB for the first 10 TB, then less (the total of every part that answers a client counts); the first 100 GB free is not applied. Counted for the part that answers a client directly, at the request size you set.',
        ...at('datatransfer'),
      },
      charges: [
        {
          meter: 'hour',
          label: 'Load balancer hours',
          perHour: 0.0225,
          ...at('elb'),
        },
        {
          meter: 'capacity',
          label: 'Capacity units',
          perUnitHour: 0.008,
          rpsPerUnit: 25,
          gbPerHourPerUnit: 1,
          note: 'A unit is 25 new connections a second or 1 GB an hour, whichever is higher. Every request is counted as a new connection, which is the most it can be; connections that are reused cost less. Rule evaluations and active connections are not counted.',
          ...at('elb'),
        },
      ],
      alsoSold: [
        {
          product: 'Network Load Balancer',
          note: 'Works at the connection level, layer 4, and suits TCP traffic that needs extreme performance. The balancer here is the HTTP one.',
        },
        {
          product: 'Gateway Load Balancer',
          note: 'Deploys, scales and runs third-party virtual network appliances. It is for inspecting traffic, not for sharing it between application servers.',
        },
        {
          product: 'AWS Global Accelerator',
          note: 'Gives two static anycast IP addresses as the fixed entry point in front of load balancer, EC2 or Elastic IP endpoints, in one or more regions. It works at layer 4.',
        },
      ],
      metrics: {
        source:
          'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-cloudwatch-metrics.html',
        namespace: 'AWS/ApplicationELB',
        names: [
          {
            name: 'RequestCount',
            reading:
              'Arriving. Counts only requests the balancer handed to a target, not ones rejected before that.',
          },
          {
            name: 'TargetResponseTime',
            reading:
              'Typical and slower requests. AWS reports seconds; the simulator shows milliseconds.',
          },
          {
            name: 'HTTPCode_Target_5XX_Count',
            reading:
              'Failing, for errors the targets returned. Errors the balancer made itself are a separate metric.',
          },
          {
            name: 'HealthyHostCount',
            reading:
              'What the health check currently believes. A dead server stays healthy until the check notices.',
          },
          {
            name: 'UnHealthyHostCount',
            reading: 'The same count from the other side.',
          },
        ],
      },
      note: 'ELB is three products. ALB is the HTTP one and the one a web system design means; NLB is layer 4, and the Classic balancer is previous generation.',
    },

    service: {
      product: 'Amazon EC2',
      short: 'EC2',
      egress: {
        label: 'Data transfer out to the internet',
        perGb: 0.09,
        tiers: INTERNET_OUT_TIERS,
        note: 'From US East, in steps over the month: $0.09 a GB for the first 10 TB, then less (the total of every part that answers a client counts); the first 100 GB free is not applied. Counted for the part that answers a client directly, at the request size you set.',
        ...at('datatransfer'),
      },
      alsoSold: [
        {
          product: 'Amazon ECS, Amazon EKS and AWS Fargate',
          note: 'Containers can run on EC2 or on Fargate, which is serverless compute for containers and works with both ECS and EKS, so there is no machine to size. EKS is managed Kubernetes. Fargate bills for the vCPU, memory and storage the containers ask for. Here a container service is the same box with the same slots.',
        },
        {
          product: 'AWS Elastic Beanstalk',
          note: 'Deploys a web application and sets up the provisioning, load balancing, auto scaling and health monitoring around it. It is a way of creating these boxes, not a different kind of box.',
        },
      ],
      note: 'The instance a student pictures when they say "a server". ECS, EKS and App Runner all schedule onto the same hardware, so the sizes below are what any of them ultimately buy.',
      sizes: [
        {
          name: 't3.micro',
          vcpu: 2,
          memory: 1,
          memoryUnit: 'GiB',
          // Burstable. The baseline is a fraction of this and the instance
          // spends credit to reach it, so the wording matters more here
          // than on the fixed-performance classes below.
          network: 'Up to 5 Gigabit',
          pricePerHour: 0.0104,
          pricedOn: PRICED_ON,
          source: PRICE_LIST_API,
        },
        {
          name: 't3.medium',
          vcpu: 2,
          memory: 4,
          memoryUnit: 'GiB',
          network: 'Up to 5 Gigabit',
          pricePerHour: 0.0416,
          pricedOn: PRICED_ON,
          source: PRICE_LIST_API,
        },
        {
          name: 'm6i.large',
          vcpu: 2,
          memory: 8,
          memoryUnit: 'GiB',
          network: 'Up to 12500 Megabit',
          pricePerHour: 0.096,
          pricedOn: PRICED_ON,
          source: PRICE_LIST_API,
        },
        {
          name: 'm6i.xlarge',
          vcpu: 4,
          memory: 16,
          memoryUnit: 'GiB',
          network: 'Up to 12500 Megabit',
          pricePerHour: 0.192,
          pricedOn: PRICED_ON,
          source: PRICE_LIST_API,
        },
        {
          name: 'm6i.2xlarge',
          vcpu: 8,
          memory: 32,
          memoryUnit: 'GiB',
          network: 'Up to 12500 Megabit',
          pricePerHour: 0.384,
          pricedOn: PRICED_ON,
          source: PRICE_LIST_API,
        },
      ],
    },

    db: {
      product: 'Amazon RDS',
      short: 'RDS',
      metrics: {
        source:
          'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-metrics.html',
        namespace: 'AWS/RDS',
        names: [
          {
            name: 'CPUUtilization',
            reading: 'Busy, roughly. The simulator counts slots in use, not CPU.',
          },
          {
            name: 'DatabaseConnections',
            reading: 'Being handled now, roughly: client connections.',
          },
          {
            name: 'ReadLatency',
            reading: 'Time per disk read, not the time a request takes end to end.',
          },
          {
            name: 'WriteLatency',
            reading: 'Time per disk write, not the time a request takes end to end.',
          },
        ],
      },
      note: 'RDS runs the engine a student already knows, usually PostgreSQL or MySQL. Neither of the other two choices below is the honest default for a box labelled "database". Prices below are RDS PostgreSQL, Single-AZ; Multi-AZ costs more.',
      alsoSold: [
        {
          product: 'Amazon Aurora Serverless v2',
          note: 'Capacity is measured in Aurora capacity units, about 2 GiB of memory each with matching CPU and networking, and moves in steps as small as 0.5 unit, usually without a pause. The simulator has no database that resizes itself: set the slots by hand.',
        },
        {
          product: 'Amazon DocumentDB',
          note: 'A managed document database with MongoDB compatibility, for data that is documents rather than rows.',
        },
        {
          product: 'Amazon Redshift',
          note: 'A managed data warehouse for analytics over large data, which is a different workload from request and response traffic.',
        },
        {
          product: 'Amazon Aurora',
          note: 'AWS-built, MySQL and PostgreSQL compatible. Data sits in a cluster volume copied six ways across three Availability Zones, and a cluster takes one to 15 replicas that all read that same volume. AWS gives failover as typically within 30 seconds. The sizes and prices here are RDS, not Aurora.',
        },
        {
          product: 'Amazon DynamoDB',
          note: 'Not relational, and not sized by machine. The Sharded store is the box that behaves like it.',
        },
      ],
      sizes: [
        {
          name: 'db.t4g.micro',
          vcpu: 2,
          memory: 1,
          memoryUnit: 'GiB',
          network: 'Up to 5 Gigabit',
          pricePerHour: 0.016,
          pricedOn: PRICED_ON,
          source: PRICE_LIST_API_RDS,
        },
        {
          name: 'db.t3.medium',
          vcpu: 2,
          memory: 4,
          memoryUnit: 'GiB',
          // AWS publishes a WORD here, not a rate. Left as written rather
          // than guessing what "Moderate" is in Gbps.
          network: 'Low to Moderate',
          pricePerHour: 0.072,
          pricedOn: PRICED_ON,
          source: PRICE_LIST_API_RDS,
        },
        {
          name: 'db.m6i.large',
          vcpu: 2,
          memory: 8,
          memoryUnit: 'GiB',
          network: 'Up to 12.5 Gbps',
          pricePerHour: 0.178,
          pricedOn: PRICED_ON,
          source: PRICE_LIST_API_RDS,
        },
        {
          name: 'db.r6g.large',
          vcpu: 2,
          memory: 16,
          memoryUnit: 'GiB',
          network: 'Up to 10 Gigabit',
          pricePerHour: 0.225,
          pricedOn: PRICED_ON,
          source: PRICE_LIST_API_RDS,
        },
        {
          name: 'db.r6g.xlarge',
          vcpu: 4,
          memory: 32,
          memoryUnit: 'GiB',
          network: 'Up to 10 Gigabit',
          pricePerHour: 0.45,
          pricedOn: PRICED_ON,
          source: PRICE_LIST_API_RDS,
        },
      ],
    },

    cache: {
      product: 'Amazon ElastiCache',
      short: 'ElastiCache',
      metrics: {
        source:
          'https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/CacheMetrics.Redis.html',
        namespace: 'AWS/ElastiCache',
        names: [
          {
            name: 'CacheHitRate',
            reading:
              'The hit rate. A percentage on a node-based cluster, a 0 to 1 ratio on a serverless cache.',
          },
          {
            name: 'CurrConnections',
            reading: 'Client connections, not counting read replicas.',
          },
          {
            name: 'EngineCPUUtilization',
            reading: 'CPU of the single engine thread, which is what saturates first.',
          },
          {
            name: 'Evictions',
            reading:
              'Keys removed because memory ran out. Memory is not modelled here.',
          },
        ],
      },
      note: "Prices below are the Redis OSS node-hour rate. Valkey is cheaper and Memcached matches Redis, so the engine choice moves the number. The memory figures are AWS's own and are not round: a cache.r6g.large is published as 13.07 GiB, being what is left for data after the node reserves its own.",
      sizes: [
        {
          name: 'cache.t4g.micro',
          vcpu: 2,
          memory: 0.5,
          memoryUnit: 'GiB',
          network: 'Up to 5 Gigabit',
          // The one node type in this list with a lower ceiling than the
          // 65000 that every other type defaults to.
          maxConnections: 20000,
          pricePerHour: 0.016,
          pricedOn: PRICED_ON,
          source: `${PRICE_LIST_API_ELASTICACHE} (specs and price); ${ELASTICACHE_PARAMS} (maxclients)`,
        },
        {
          name: 'cache.t4g.medium',
          vcpu: 2,
          memory: 3.09,
          memoryUnit: 'GiB',
          network: 'Up to 5 Gigabit',
          maxConnections: 65000,
          pricePerHour: 0.065,
          pricedOn: PRICED_ON,
          source: `${PRICE_LIST_API_ELASTICACHE} (specs and price); ${ELASTICACHE_PARAMS} (maxclients)`,
        },
        {
          name: 'cache.m7g.large',
          vcpu: 2,
          memory: 6.38,
          memoryUnit: 'GiB',
          network: 'Up to 12.5 Gigabit',
          maxConnections: 65000,
          pricePerHour: 0.158,
          pricedOn: PRICED_ON,
          source: `${PRICE_LIST_API_ELASTICACHE} (specs and price); ${ELASTICACHE_PARAMS} (maxclients)`,
        },
        {
          name: 'cache.r6g.large',
          vcpu: 2,
          memory: 13.07,
          memoryUnit: 'GiB',
          network: 'Up to 10 Gigabit',
          maxConnections: 65000,
          pricePerHour: 0.206,
          pricedOn: PRICED_ON,
          source: `${PRICE_LIST_API_ELASTICACHE} (specs and price); ${ELASTICACHE_PARAMS} (maxclients)`,
        },
        {
          name: 'cache.r6g.xlarge',
          vcpu: 4,
          memory: 26.32,
          memoryUnit: 'GiB',
          network: 'Up to 10 Gigabit',
          maxConnections: 65000,
          pricePerHour: 0.411,
          pricedOn: PRICED_ON,
          source: `${PRICE_LIST_API_ELASTICACHE} (specs and price); ${ELASTICACHE_PARAMS} (maxclients)`,
        },
      ],
    },

    queue: {
      product: 'Amazon SQS',
      short: 'SQS',
      requests: {
        perMillion: 0.4,
        unit: 'requests',
        tiers: SQS_STANDARD_TIERS,
        note: 'A standard queue at $0.40 per million requests for the first 100 billion a month, then $0.30 and $0.24; FIFO is $0.50. SQS bills every API call, and a message takes several (send, receive, delete), while the simulator counts one per message, so this is a floor.',
        pricedOn: REQUESTS_PRICED_ON,
        source: PRICE_SQS,
      },
      alsoSold: [
        {
          product: 'Amazon MQ',
          note: 'Managed ActiveMQ and RabbitMQ brokers, for applications that already speak those protocols. SQS is the simpler choice when nothing needs them.',
        },
      ],
      metrics: {
        source:
          'https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-available-cloudwatch-metrics.html',
        namespace: 'AWS/SQS',
        names: [
          {
            name: 'ApproximateNumberOfMessagesVisible',
            reading: 'Waiting in line: the backlog available to read.',
          },
          {
            name: 'ApproximateNumberOfMessagesNotVisible',
            reading: 'Being handled now: received and not yet deleted.',
          },
          {
            name: 'ApproximateAgeOfOldestMessage',
            reading: 'How long the oldest message has waited, in seconds.',
          },
        ],
      },
      note: 'A queue one consumer drains. Kafka-style fan-out to many independent readers is a different shape and belongs on the stream broker.',
    },

    worker: {
      product: 'Amazon EC2',
      short: 'EC2',
      alsoSold: [
        {
          product: 'AWS Batch',
          note: 'Runs batch jobs and provisions the compute for them itself, on Fargate, on EC2 including Spot, or on EKS. A worker draining a queue is the nearest picture of it here.',
        },
      ],
      note: 'A worker is a server that reads from a queue instead of from a socket, so it is the same EC2 hardware as a service. Sizes are shared with `service` rather than repeated, because repeating them would let the two drift.',
      sizesFrom: 'service',
    },

    cdn: {
      product: 'Amazon CloudFront',
      short: 'CloudFront',
      charges: [
        {
          meter: 'perGb',
          of: 'served',
          label: 'Data transfer out',
          perGb: 0.085,
          tiers: CLOUDFRONT_OUT_TIERS,
          note: 'To the internet from the United States, in steps over the month ($0.085 a GB for the first 10 TB, down to $0.02 above 5 PB). Other regions cost more or less, and traffic to the origin is billed separately.',
          ...at('cloudfront'),
        },
        {
          meter: 'perMillion',
          label: 'HTTPS requests',
          perMillion: 1,
          unit: 'requests',
          note: 'The United States rate for HTTPS, $0.0100 per 10,000.',
          ...at('cloudfront'),
        },
      ],
    },

    objectstore: {
      product: 'Amazon S3',
      short: 'S3',
      charges: [
        {
          meter: 'perGb',
          of: 'stored',
          label: 'Storage',
          perGb: 0.023,
          tiers: S3_STORAGE_TIERS,
          note: 'S3 Standard, in steps over the month ($0.023 a GB for the first 50 TB, then $0.022 to 500 TB, then $0.021). Free tier not applied.',
          ...at('s3'),
        },
        {
          meter: 'perMillion',
          share: 'reads',
          label: 'GET requests',
          perMillion: 0.4,
          unit: 'GETs',
          ...at('s3'),
        },
        {
          meter: 'perMillion',
          share: 'writes',
          label: 'PUT requests',
          perMillion: 5,
          unit: 'PUTs',
          ...at('s3'),
        },
      ],
      alsoSold: [
        {
          product: 'Amazon EBS, EFS and FSx',
          note: 'Block and file storage that attaches to servers. A server’s disk is not a part in the simulator, so none of them is modelled.',
        },
      ],
    },

    searchindex: {
      product: 'Amazon OpenSearch Service',
      short: 'OpenSearch Service',
      defaultSize: 'r6g.large.search',
      sizes: [
        {
          name: 't3.medium.search',
          vcpu: 2,
          memory: 4,
          memoryUnit: 'GiB',
          pricePerHour: 0.073,
          pricedOn: '2026-12-10',
          source: priceList('AmazonES'),
        },
        {
          name: 'm6g.large.search',
          vcpu: 2,
          memory: 8,
          memoryUnit: 'GiB',
          pricePerHour: 0.128,
          pricedOn: '2026-12-10',
          source: priceList('AmazonES'),
        },
        {
          name: 'm6g.xlarge.search',
          vcpu: 4,
          memory: 16,
          memoryUnit: 'GiB',
          pricePerHour: 0.256,
          pricedOn: '2026-12-10',
          source: priceList('AmazonES'),
        },
        {
          name: 'm6g.2xlarge.search',
          vcpu: 8,
          memory: 32,
          memoryUnit: 'GiB',
          pricePerHour: 0.511,
          pricedOn: '2026-12-10',
          source: priceList('AmazonES'),
        },
        {
          name: 'r6g.large.search',
          vcpu: 2,
          memory: 16,
          memoryUnit: 'GiB',
          pricePerHour: 0.167,
          pricedOn: '2026-12-10',
          source: priceList('AmazonES'),
        },
        {
          name: 'r6g.xlarge.search',
          vcpu: 4,
          memory: 32,
          memoryUnit: 'GiB',
          pricePerHour: 0.335,
          pricedOn: '2026-12-10',
          source: priceList('AmazonES'),
        },
        {
          name: 'r6g.2xlarge.search',
          vcpu: 8,
          memory: 64,
          memoryUnit: 'GiB',
          pricePerHour: 0.669,
          pricedOn: '2026-12-10',
          source: priceList('AmazonES'),
        },
        {
          name: 'r6g.4xlarge.search',
          vcpu: 16,
          memory: 128,
          memoryUnit: 'GiB',
          pricePerHour: 1.339,
          pricedOn: '2026-12-10',
          source: priceList('AmazonES'),
        },
      ],
    },

    timeseriesdb: {
      product: 'Amazon Timestream for InfluxDB',
      short: 'Timestream for InfluxDB',
      note: 'Timestream now covers time series through managed InfluxDB, which is also the engine a student is most likely to have met.',
    },

    graphdb: {
      product: 'Amazon Neptune',
      short: 'Neptune',
    },

    coldstorage: {
      product: 'Amazon S3 Glacier',
      short: 'S3 Glacier',
      note: 'A storage class of S3 rather than a separate service, chosen because the retrieval delay is the thing being taught.',
    },

    vectordb: {
      product: 'Amazon OpenSearch Serverless (vector search collection)',
      short: 'OpenSearch Serverless',
      note: 'AWS sells no standalone vector database. The nearest purpose-built thing is a vector search collection on OpenSearch Serverless, which is also what Bedrock knowledge bases default to.',
    },

    streambroker: {
      product: 'Amazon Kinesis Data Streams',
      short: 'Kinesis Data Streams',
      charges: [
        {
          meter: 'unitHour',
          label: 'Shard hours',
          perHour: 0.015,
          units: 'partitions',
          note: 'Provisioned mode, one shard for each partition set.',
          ...at('kinesis'),
        },
        {
          meter: 'perMillion',
          label: 'PUT payload units',
          perMillion: 0.014,
          unit: 'payload units',
          unitKb: 25,
          note: 'One unit for every 25 KB of a record, rounded up.',
          ...at('kinesis'),
        },
      ],
      alsoSold: [
        {
          product: 'Amazon MSK',
          note: 'Managed Apache Kafka. Choose it when the lesson depends on Kafka itself rather than on partitioned streaming.',
        },
      ],
      metrics: {
        source:
          'https://docs.aws.amazon.com/streams/latest/dev/monitoring-with-cloudwatch.html',
        namespace: 'AWS/Kinesis',
        names: [
          {
            name: 'GetRecords.IteratorAgeMilliseconds',
            reading:
              'How far readers are behind, as an age. The simulator shows the lag in messages.',
          },
        ],
      },
      note: 'Kinesis is the AWS-native one and shows the shard model plainly. Amazon MSK is the choice if the lesson depends on Kafka itself rather than on partitioned streaming.',
    },

    pubsub: {
      product: 'Amazon SNS',
      short: 'SNS',
      requests: {
        perMillion: 0.5,
        unit: 'requests',
        tiers: SNS_REQUEST_TIERS,
        note: 'Publish requests at $0.50 per million after the first million a month, which is free. Deliveries to subscribers are billed separately by protocol and are not counted.',
        pricedOn: REQUESTS_PRICED_ON,
        source: PRICE_SNS,
      },
      alsoSold: [
        {
          product: 'Amazon EventBridge event bus',
          note: 'An event bus receives events and delivers them to zero or more targets, according to rules that match the event. SNS fans every message out to every subscriber; a bus decides who gets which.',
        },
      ],
      note: 'Fan-out to subscribers, as against SQS, which is one queue drained by one consumer group. The pair is usually taught together.',
    },

    websocket: {
      product: 'Amazon API Gateway (WebSocket API)',
      short: 'API Gateway WebSocket API',
      requests: {
        perMillion: 1.0,
        unit: 'messages',
        tiers: APIGW_WEBSOCKET_TIERS,
        note: 'Messages only, at $1 per million for the first billion a month, then $0.80. Connection minutes are billed as well, at $0.25 per million, and are not counted here.',
        pricedOn: REQUESTS_PRICED_ON,
        source: PRICE_API_GATEWAY,
      },
      note: 'A distinct API type from the REST and HTTP ones, because it holds the connection open and bills per connection-minute.',
    },

    apigateway: {
      product: 'Amazon API Gateway',
      short: 'API Gateway',
      egress: {
        label: 'Data transfer out to the internet',
        perGb: 0.09,
        tiers: INTERNET_OUT_TIERS,
        note: 'From US East, in steps over the month: $0.09 a GB for the first 10 TB, then less (the total of every part that answers a client counts); the first 100 GB free is not applied. Counted for the part that answers a client directly, at the request size you set.',
        ...at('datatransfer'),
      },
      requests: {
        perMillion: 1.0,
        unit: 'requests',
        tiers: APIGW_HTTP_TIERS,
        note: 'The HTTP API rate, $1 per million for the first 300 million a month, then $0.90. A REST API costs $3.50 per million for the first 333 million. Counts completed requests.',
        pricedOn: REQUESTS_PRICED_ON,
        source: PRICE_API_GATEWAY,
      },
      note: 'The HTTP API is the cheaper and simpler of the two request/response types; the REST API is the one with the fuller feature set.',
    },

    lambda: {
      product: 'AWS Lambda',
      short: 'Lambda',
      defaultSize: '128 MB',
      sizes: [
        ...[128, 256, 512, 1024, 2048, 4096, 10240].map((mb) => ({
          name: `${mb} MB`,
          memory: mb / 1024,
          memoryUnit: 'GiB' as const,
          source:
            'https://docs.aws.amazon.com/lambda/latest/dg/configuration-memory.html',
        })),
      ],
      charges: [
        {
          meter: 'busy',
          label: 'Duration',
          perGbSecond: 0.0000166667,
          note: 'Billed on the memory set and the time an invocation runs, waiting on what it calls included, at the first tier. Free tier not applied.',
          ...at('lambda'),
        },
      ],
      requests: {
        perMillion: 0.2,
        unit: 'requests',
        note: 'Requests only, at $0.20 per million. Duration is billed on top, by the memory given to the function and the seconds it runs, and is its own line below. Counts completed requests.',
        pricedOn: REQUESTS_PRICED_ON,
        source: PRICE_LAMBDA,
      },
      alsoSold: [
        {
          product: 'AWS Step Functions',
          note: 'Coordinates the parts of an application as visual workflows. It does the sequencing, not the work, so the work still sits in the functions or servers it calls.',
        },
      ],
      metrics: {
        source:
          'https://docs.aws.amazon.com/lambda/latest/dg/monitoring-metrics-types.html',
        namespace: 'AWS/Lambda',
        names: [
          {
            name: 'Invocations',
            reading: 'Completed work. Throttled requests are not counted.',
          },
          { name: 'Errors', reading: 'Failing, including timeouts.' },
          {
            name: 'Throttles',
            reading:
              'Turned away: requests refused because no concurrency was free. AWS suggests alarming on any non-zero value.',
          },
          {
            name: 'ConcurrentExecutions',
            reading: 'Slots in use, against the concurrency limit.',
          },
          {
            name: 'Duration',
            reading: 'Typical request, not counting the cold start.',
          },
        ],
      },
    },

    cron: {
      product: 'Amazon EventBridge Scheduler',
      short: 'EventBridge Scheduler',
      note: 'The current scheduling product. EventBridge rules on a schedule expression still work and are what older material shows.',
    },

    ratelimiter: {
      product: 'AWS WAF (rate-based rules)',
      short: 'WAF rate-based rule',
      charges: [
        {
          meter: 'month',
          label: 'Web ACL',
          perMonth: 5,
          ...at('waf'),
        },
        {
          meter: 'month',
          label: 'Rule',
          perMonth: 1,
          note: 'One rule, the rate-based one. Each further rule or rule group is billed on top.',
          ...at('waf'),
        },
        {
          meter: 'perMillion',
          label: 'Requests inspected',
          perMillion: 0.6,
          unit: 'requests',
          note: 'Up to 1,500 WCU and 16 KB of body; larger ones cost more.',
          ...at('waf'),
        },
      ],
      note: 'Two different products limit rate. WAF drops abusive traffic at the edge, which is what a rate limiter in a diagram usually means; API Gateway usage plans throttle a known caller to a quota.',
    },

    replica: {
      product: 'Amazon RDS read replica',
      short: 'RDS read replica',
      metrics: {
        source:
          'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-metrics.html',
        namespace: 'AWS/RDS',
        names: [
          {
            name: 'ReplicaLag',
            reading:
              'How far the replica trails its source. Aurora reports AuroraReplicaLag instead.',
          },
        ],
      },
      note: 'Not a separate product. A replica is an RDS instance sized on its own, so the `db` sizes apply.',
      alsoSold: [
        {
          product: 'Amazon Aurora replica',
          note: 'Reads the cluster volume instead of keeping its own copy of the data, so AWS puts its lag in the tens of milliseconds, and it is also a failover target. Here the lag is a setting you choose, and a replica does not take over from a failed primary.',
        },
      ],
    },

    shard: {
      product: 'Amazon DynamoDB',
      short: 'DynamoDB',
      charges: [
        {
          meter: 'perMillion',
          share: 'reads',
          label: 'Read request units',
          perMillion: 0.125,
          unit: 'read units',
          unitKb: 4,
          note: 'On-demand, strongly consistent: one unit for every 4 KB read, rounded up. An eventually consistent read costs half.',
          ...at('dynamodb'),
        },
        {
          meter: 'perMillion',
          share: 'writes',
          label: 'Write request units',
          perMillion: 0.625,
          unit: 'write units',
          unitKb: 1,
          note: 'On-demand: one unit for every 1 KB written, rounded up.',
          ...at('dynamodb'),
        },
        {
          meter: 'perGb',
          of: 'stored',
          label: 'Storage',
          perGb: 0.25,
          tiers: DYNAMODB_STORAGE_TIERS,
          note: 'Standard table class: the first 25 GB a month are free, across every table, then $0.25 a GB.',
          ...at('dynamodb'),
        },
      ],
      metrics: {
        source:
          'https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/metrics-dimensions.html',
        namespace: 'AWS/DynamoDB',
        names: [
          {
            name: 'ThrottledRequests',
            reading:
              'Turned away. Counts a request once however many of its events were throttled.',
          },
          {
            name: 'ConsumedWriteCapacityUnits',
            reading: 'Work done on writes. Capacity units are not modelled here.',
          },
          {
            name: 'ConsumedReadCapacityUnits',
            reading: 'Work done on reads. Capacity units are not modelled here.',
          },
          {
            name: 'SuccessfulRequestLatency',
            reading:
              'Typical request, measured on the service side for successful requests only.',
          },
        ],
      },
      note: 'A DynamoDB table is split into partitions by key, which is what a shard is here. AWS states that one partition serves at most 3,000 read units and 1,000 write units a second, and that a single hot item gets no more than that, so one hot key meets a ceiling that more partitions cannot raise. Adaptive capacity and burst capacity let a real table ride out a hot key for longer than this model does, but they do not lift the ceiling. Provisioned and on-demand capacity are not modelled.',
      alsoSold: [
        {
          product: 'Amazon Keyspaces',
          note: 'Serverless and compatible with Apache Cassandra, and scales tables up and down with traffic. As with a DynamoDB table, a key decides which partition takes a request.',
        },
        {
          product: 'Amazon RDS or Aurora, sharded by the application',
          note: 'AWS sells no sharding product for them. A shard is one more independent database and the application decides what goes where, which is the point worth teaching.',
        },
      ],
    },

    edgecompute: {
      product: 'Amazon CloudFront Functions',
      short: 'CloudFront Functions',
      note: 'Two options run at the edge. CloudFront Functions is the light one, for header and URL work at the point of presence; Lambda@Edge runs longer and costs more.',
    },

    autoscaler: {
      product: 'Amazon EC2 Auto Scaling',
      short: 'EC2 Auto Scaling',
      note: 'An Auto Scaling group with a target tracking policy is this node: it holds average utilisation near a target by adding and removing instances. A new instance is not counted until its instance warmup has passed, which is the lag the simulator shows after a scale-up.',
    },

    region: {
      product: 'Amazon Route 53 (failover routing)',
      short: 'Route 53 failover',
      charges: [
        {
          meter: 'perMillion',
          label: 'DNS queries',
          perMillion: 0.4,
          unit: 'queries',
          tiers: ROUTE53_QUERY_TIERS,
          note: 'Standard queries: $0.40 per million for the first billion a month, then $0.20. The hosted zone ($0.50 a month) and health checks are not counted.',
          ...at('route53'),
        },
      ],
      note: 'Health-checked DNS failover between endpoints, so a cutover takes the time to detect the failure plus DNS caching, never zero. It also stands in for RDS Multi-AZ: the standby takes over by itself, after a gap in which nothing is served. AWS documents that gap as typically under 35 seconds for a Multi-AZ DB cluster and about one to two minutes for a Multi-AZ DB instance, and gives Aurora failover as typically within 30 seconds. Route 53 has other routing policies besides failover; only failover is modelled.',
    },

    retryqueue: {
      product: 'Amazon SQS dead-letter queue',
      short: 'SQS dead-letter queue',
      requests: {
        perMillion: 0.4,
        unit: 'requests',
        tiers: SQS_STANDARD_TIERS,
        note: 'The same queue pricing as SQS itself, $0.40 per million for standard. One request per message is a floor: each attempt to receive one is a call as well.',
        pricedOn: REQUESTS_PRICED_ON,
        source: PRICE_SQS,
      },
      metrics: {
        source:
          'https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-available-cloudwatch-metrics.html',
        namespace: 'AWS/SQS',
        names: [
          {
            name: 'ApproximateNumberOfMessagesVisible',
            reading:
              'On the dead-letter queue, the messages parked after the retry budget. AWS recommends alarming on it, since NumberOfMessagesSent does not count messages routed there.',
          },
          {
            name: 'ApproximateNumberOfMessagesNotVisible',
            reading: 'Messages received and not yet deleted: the ones in flight.',
          },
        ],
      },
      note: "A source queue with a redrive policy moves a message here after it has been received `maxReceiveCount` times without being deleted. The retry budget and the dead-letter shelf in the simulator are those two settings. The queue's timeout plays the part of the visibility timeout: when a consumer takes longer than it, the message is delivered again while the first attempt is still running. Measured here, a worker that needs 800ms behind a 300ms timeout had every message redelivered three times and dead-lettered, and still did the work again each time.",
    },

    transcoder: {
      product: 'AWS Elemental MediaConvert',
      short: 'MediaConvert',
      charges: [
        {
          meter: 'perMinute',
          label: 'Minutes transcoded',
          perMinute: 0.015,
          note: 'Basic tier, HD, AVC/H.264, up to 30 fps, single pass. Other codecs, frame rates and the Pro tier cost more, and a minute is of output.',
          ...at('mediaconvert'),
        },
      ],
      note: 'The file-based transcoder, which is the batch "convert this upload" job. MediaLive is the live-stream counterpart. Elastic Transcoder is the previous generation.',
    },
  },
};
