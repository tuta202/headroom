import type { GbTier, MillionTier, Vendor } from './types';

/* ------------------------------------------------------------------ *
 * Google Cloud: product names and published hardware specs.
 *
 * WHAT THIS FILE IS.
 *
 * Two kinds of fact, and nothing else. First, what Google calls the thing
 * a student already understands generically: a load balancer is "Cloud Load
 * Balancing", a database is "Cloud SQL". Second, for the handful of kinds
 * where picking a size is a real decision, the sizes Google publishes, with
 * the vCPU count, the memory, the network ceiling and the on-demand price.
 *
 * WHAT THIS FILE IS NOT.
 *
 * It is not a model of anything. No number here is turned into simulator
 * behaviour in this file, and nothing here says how many requests a
 * machine serves or how long one takes. Google does not publish that,
 * because it depends entirely on what the software does. That derivation
 * lives in `derive.ts`, alone and labelled, and the interface tells the
 * reader which numbers are derived rather than quoted.
 *
 * THE RULE FOR EVERY NUMBER BELOW.
 *
 * Published, with the URL it came from, or absent. AGENTS.md asks for
 * measured numbers and forbids plausible-looking ones, so a field Google
 * does not state is simply missing rather than filled in with something
 * reasonable. Several fields are missing for exactly that reason, and each
 * gap is explained where it occurs.
 *
 * UNITS. Google publishes Compute Engine machine memory as "Memory (GB)"
 * in the machine-type docs, while the pricing page for the same machines
 * writes GiB and states that Compute Engine counts memory "in JEDEC binary
 * gigabytes (GB) also known as gibibytes (GiB)". The two are the same
 * quantity under two spellings. `memoryUnit` records the docs' own spelling
 * per entry rather than converting, because converting is where a quoted
 * figure quietly becomes an approximated one.
 *
 * NETWORK. Kept as the vendor's own text, never a number. Google's own
 * footnote is that "Maximum egress bandwidth cannot exceed the number
 * given. Actual egress bandwidth depends on the destination IP address and
 * other factors." That is a ceiling, and "Up to 10 Gbps" stored as `10`
 * would read as a promise the vendor did not make.
 * ------------------------------------------------------------------ */

/** Every price in this file is the on-demand rate for this region. */
const REGION = 'us-central1 (Iowa)';

/** The day the prices below were read off Google's pricing pages. */
const PRICED_ON = '2026-08-28';

const MACHINE_TYPES_DOC =
  'https://docs.cloud.google.com/compute/docs/general-purpose-machines';
const COMPUTE_PRICING =
  'https://cloud.google.com/products/compute/pricing/general-purpose';

/** Documentation pages the monitoring names below were read from. */
const LB_METRICS_DOC = 'https://docs.cloud.google.com/load-balancing/docs/metrics';
const COMPUTE_METRICS_DOC =
  'https://docs.cloud.google.com/monitoring/api/metrics_gcp_c';
const CLOUD_SQL_METRICS_DOC =
  'https://docs.cloud.google.com/sql/docs/mysql/admin-api/metrics';
const PUBSUB_METRICS_DOC = 'https://docs.cloud.google.com/pubsub/docs/monitoring';
const MEMORYSTORE_METRICS_DOC =
  'https://docs.cloud.google.com/memorystore/docs/redis/supported-monitoring-metrics';
const CLOUD_RUN_METRICS_DOC = 'https://docs.cloud.google.com/run/docs/monitoring';

/**
 * The bill lines beyond a machine size, read from Google's pricing pages for
 * each product on the date below, in US dollars, at the first tier, free
 * tiers not applied. Cloud Run is priced here for requests that are being
 * handled (CPU and memory billed only while a request runs).
 */
const CHARGES_PRICED_ON = '2026-12-16';
const CLOUD_RUN_PRICING = 'https://cloud.google.com/run/pricing';
const NETWORK_PRICING = 'https://cloud.google.com/vpc/network-pricing';
/**
 * Cloud CDN cache data transfer out to North America, from the Cloud CDN
 * pricing page (read 2026-12-17): per GiB, steps over the month's total for
 * the account. The page gives them in TiB: 10, 150 and 1,000.
 */
const CDN_OUT_TIERS: readonly GbTier[] = [
  { upToGb: 10_240, perGb: 0.08 },
  { upToGb: 153_600, perGb: 0.055 },
  { upToGb: 1_024_000, perGb: 0.03 },
  { perGb: 0.02 },
];
/** API Gateway calls, from the API Gateway pricing page (read 2026-12-17): per billing account. */
const API_GATEWAY_CALL_TIERS: readonly MillionTier[] = [
  { upToMillion: 2, perMillion: 0 },
  { upToMillion: 1_000, perMillion: 3 },
  { perMillion: 1.5 },
];

/**
 * Premium Tier internet egress to North America, from the Network pricing page,
 * read 2026-12-17: per GiB, steps over the month's total for the account.
 */
const INTERNET_OUT_TIERS: readonly GbTier[] = [
  { upToGb: 1, perGb: 0 },
  { upToGb: 1_024, perGb: 0.12 },
  { upToGb: 10_240, perGb: 0.11 },
  { perGb: 0.08 },
];

const at = (source: string) => ({ pricedOn: CHARGES_PRICED_ON, source });
const CLOUD_RUN_SIZES = [
  [1, 0.5, '1 vCPU, 512 MiB'],
  [1, 1, '1 vCPU, 1 GiB'],
  [2, 2, '2 vCPU, 2 GiB'],
  [2, 4, '2 vCPU, 4 GiB'],
  [4, 8, '4 vCPU, 8 GiB'],
].map(([vcpu, memory, name]) => ({
  name: name as string,
  vcpu: vcpu as number,
  memory: memory as number,
  memoryUnit: 'GiB' as const,
  source: 'https://cloud.google.com/run/docs/configuring/services/memory-limits',
}));
const CLOUD_RUN_CHARGES = [
  {
    meter: 'busy',
    label: 'CPU and memory while a request runs',
    perVcpuSecond: 0.000024,
    perGbSecond: 0.0000025,
    sharedBy: 80,
    note: 'Request-based billing, the first tier: an instance is billed while it is processing a request, and takes up to 80 at once, the default. Steady arrivals are assumed. Rounding up to 100 ms and the free tier are not applied.',
    ...at(CLOUD_RUN_PRICING),
  },
  {
    meter: 'perMillion',
    label: 'Requests',
    perMillion: 0.4,
    unit: 'requests',
    ...at(CLOUD_RUN_PRICING),
  },
] as const;

export const GCP: Vendor = {
  id: 'gcp',
  label: 'Google Cloud',
  region: REGION,
  kinds: {
    client: {
      product: 'Client',
      // Not a product. The browser or phone calling the system is outside
      // the cloud account, and naming a Google product here would invent a
      // component the student is not paying for.
    },

    lb: {
      product: 'Cloud Load Balancing',
      egress: {
        label: 'Internet data transfer out',
        perGb: 0.12,
        tiers: INTERNET_OUT_TIERS,
        note: 'Premium Tier to North America from Iowa (us-central1), in steps over the month: the first GiB free, $0.12 to 1,024 GiB, $0.11 to 10,240 GiB, $0.08 above (the total of every part that answers a client counts). Counted for the part that answers a client directly, at the request size you set.',
        ...at(NETWORK_PRICING),
      },
      charges: [
        {
          meter: 'hour',
          label: 'Forwarding rule hours',
          perHour: 0.025,
          note: 'The first five forwarding rules, for the external Application Load Balancer.',
          ...at(NETWORK_PRICING),
        },
        {
          meter: 'perGb',
          of: 'served',
          label: 'Data processed',
          perGb: 0.008,
          note: 'Iowa (us-central1), regional load balancers. Outbound data at $0.008 per GiB; inbound data is billed at the same rate and is not counted. A global forwarding rule has no data processing charge.',
          ...at(NETWORK_PRICING),
        },
      ],
      alsoSold: [
        {
          product: 'Network load balancers',
          note: 'Layer 4 balancers that sit beside the Application ones under the same product name. The balancer here is the HTTP one.',
        },
      ],
      metrics: {
        source: LB_METRICS_DOC,
        namespace: 'loadbalancing.googleapis.com',
        names: [
          {
            name: 'https/request_count',
            reading:
              'Arriving, for the external Application Load Balancer. Filter by response_code_class to see the failing share.',
          },
          {
            name: 'https/total_latencies',
            reading:
              'Typical and slower requests, from the proxy receiving the first byte to sending the last. It leaves out the trip from the client to the proxy.',
          },
        ],
      },
      note: 'The layer 7 flavour is the external Application Load Balancer. Google groups every load balancer under one product name and distinguishes them by type rather than selling them separately.',
    },

    service: {
      product: 'Compute Engine',
      egress: {
        label: 'Internet data transfer out',
        perGb: 0.12,
        tiers: INTERNET_OUT_TIERS,
        note: 'Premium Tier to North America from Iowa (us-central1), in steps over the month: the first GiB free, $0.12 to 1,024 GiB, $0.11 to 10,240 GiB, $0.08 above (the total of every part that answers a client counts). Counted for the part that answers a client directly, at the request size you set.',
        ...at(NETWORK_PRICING),
      },
      alsoSold: [
        {
          product: 'Cloud Run',
          note: 'Serverless: runs HTTP request-driven workloads as services, or runs a task to completion as a job, with no machine to choose. How many requests one instance takes at once is a setting, 80 by default for a service created in the console, which is the slot count here.',
        },
        {
          product: 'GKE Autopilot',
          note: "Managed Kubernetes in which Google manages the cluster's nodes, scaling and security.",
        },
        {
          product: 'App Engine',
          note: 'A platform that deploys the application and scales it for you.',
        },
      ],
      metrics: {
        source: COMPUTE_METRICS_DOC,
        namespace: 'compute.googleapis.com',
        names: [
          {
            name: 'instance/cpu/utilization',
            reading:
              'Busy, roughly. A fraction of the allocated CPU as the hypervisor sees it, where the simulator counts slots in use, not CPU.',
          },
        ],
      },
      note: 'A plain virtual machine, chosen here because the sizes are the thing a student is picking. Cloud Run is the same workload without the machine choice, and GKE is the same workload with a cluster around it.',
      sizes: [
        // N2 is Google's mainstream general-purpose Intel series and the
        // one whose sizes read most like the textbook "4 vCPU, 16 GB box".
        {
          name: 'n2-standard-2',
          vcpu: 2,
          memory: 8,
          memoryUnit: 'GB',
          network: 'Up to 10 Gbps',
          pricePerHour: 0.097118,
          pricedOn: PRICED_ON,
          source: `${MACHINE_TYPES_DOC} and ${COMPUTE_PRICING}#n2-machine-types`,
        },
        {
          name: 'n2-standard-4',
          vcpu: 4,
          memory: 16,
          memoryUnit: 'GB',
          network: 'Up to 10 Gbps',
          pricePerHour: 0.194236,
          pricedOn: PRICED_ON,
          source: `${MACHINE_TYPES_DOC} and ${COMPUTE_PRICING}#n2-machine-types`,
        },
        {
          name: 'n2-standard-8',
          vcpu: 8,
          memory: 32,
          memoryUnit: 'GB',
          network: 'Up to 16 Gbps',
          pricePerHour: 0.388472,
          pricedOn: PRICED_ON,
          source: `${MACHINE_TYPES_DOC} and ${COMPUTE_PRICING}#n2-machine-types`,
        },
        {
          name: 'n2-standard-16',
          vcpu: 16,
          memory: 64,
          memoryUnit: 'GB',
          network: 'Up to 32 Gbps',
          pricePerHour: 0.776944,
          pricedOn: PRICED_ON,
          source: `${MACHINE_TYPES_DOC} and ${COMPUTE_PRICING}#n2-machine-types`,
        },
        // E2 is the cheap shared-core-adjacent series a student is likely to
        // actually start on, so one entry is included for the price contrast.
        {
          name: 'e2-standard-4',
          vcpu: 4,
          memory: 16,
          memoryUnit: 'GB',
          network: 'Up to 8 Gbps',
          pricePerHour: 0.13402284,
          pricedOn: PRICED_ON,
          source: `${MACHINE_TYPES_DOC} and ${COMPUTE_PRICING}#e2-machine-types`,
        },
      ],
    },

    db: {
      product: 'Cloud SQL',
      alsoSold: [
        {
          product: 'AlloyDB for PostgreSQL',
          note: 'A managed database compatible with PostgreSQL, aimed at enterprise performance and availability.',
        },
        {
          product: 'Firestore',
          note: 'A serverless NoSQL document database.',
        },
        {
          product: 'BigQuery',
          note: 'A serverless data warehouse for analytics, which is a different workload from request and response traffic.',
        },
      ],
      metrics: {
        source: CLOUD_SQL_METRICS_DOC,
        namespace: 'cloudsql.googleapis.com',
        names: [
          {
            name: 'database/cpu/utilization',
            reading:
              'Busy, roughly: the share of reserved CPU in use, usually 0 to 1 but able to go above 1. The simulator counts slots in use, not CPU.',
          },
        ],
      },
      note: 'The managed relational database a student reaches for first. Spanner is the other choice and is a different lesson: it scales horizontally and costs accordingly, so it is not the default here.',
      sizes: [
        // Cloud SQL names a custom machine as db-custom-VCPU-MEMORYMB, where
        // the memory half is megabytes. Enterprise edition allows 1 to 96
        // vCPUs at 0.9 to 6.5 GB per vCPU, a multiple of 256 MB and at least
        // 3.75 GB, so each size below is a legal configuration.
        //
        // PRICE IS COMPOSED, NOT QUOTED. Google no longer publishes a price
        // per named Cloud SQL machine type; it publishes a rate per vCPU
        // hour and per GiB hour, and the console multiplies. So each price
        // here is vCPUs * 0.0413 + GiB * 0.007, the two published Enterprise
        // edition rates for a single-zone instance in us-central1. It is
        // arithmetic on two quoted numbers rather than a third quoted
        // number, and a high-availability instance is exactly double.
        //
        // maxConnections is PostgreSQL's published default for the memory
        // band the instance falls in, not a hard ceiling. See the note on
        // each entry: the figure is banded, and MySQL does not publish an
        // equivalent per-size default at all.
        {
          name: 'db-custom-2-7680',
          vcpu: 2,
          memory: 7.5,
          memoryUnit: 'GiB',
          // 7.5 GiB lands in the "from 7.5 to < 15" band, whose published
          // default max_connections is 400.
          maxConnections: 400,
          pricePerHour: 0.1351,
          pricedOn: PRICED_ON,
          source:
            'https://cloud.google.com/sql/pricing and https://docs.cloud.google.com/sql/docs/postgres/flags',
        },
        {
          name: 'db-custom-4-16384',
          vcpu: 4,
          memory: 16,
          memoryUnit: 'GiB',
          // 16 GiB lands in the "from 15 to < 30" band, default 500.
          maxConnections: 500,
          pricePerHour: 0.2772,
          pricedOn: PRICED_ON,
          source:
            'https://cloud.google.com/sql/pricing and https://docs.cloud.google.com/sql/docs/postgres/flags',
        },
        {
          name: 'db-custom-8-32768',
          vcpu: 8,
          memory: 32,
          memoryUnit: 'GiB',
          // 32 GiB lands in the "from 30 to < 60" band, default 600.
          maxConnections: 600,
          pricePerHour: 0.5544,
          pricedOn: PRICED_ON,
          source:
            'https://cloud.google.com/sql/pricing and https://docs.cloud.google.com/sql/docs/postgres/flags',
        },
        {
          name: 'db-custom-16-65536',
          vcpu: 16,
          memory: 64,
          memoryUnit: 'GiB',
          // 64 GiB lands in the "from 60 to < 120" band, default 800.
          maxConnections: 800,
          pricePerHour: 1.1088,
          pricedOn: PRICED_ON,
          source:
            'https://cloud.google.com/sql/pricing and https://docs.cloud.google.com/sql/docs/postgres/flags',
        },
      ],
    },

    cache: {
      product: 'Memorystore for Redis',
      metrics: {
        source: MEMORYSTORE_METRICS_DOC,
        namespace: 'redis.googleapis.com',
        names: [
          {
            name: 'clients/connected',
            reading:
              'Clients connected to the instance, the closest thing to connections in use.',
          },
          {
            name: 'stats/evicted_keys',
            reading:
              'Keys removed because the instance reached its memory limit. Memory is not modelled here.',
          },
        ],
      },
      short: 'Memorystore',
      note: 'Memorystore also comes in Valkey, Memcached and Redis Cluster flavours. Plain Redis is the one a student means by "add a cache".',
      sizes: [
        // Memorystore is NOT sized by machine type. You choose a memory size
        // in GiB, and the capacity tier that size falls into sets the price
        // per GiB hour and the minimum network performance. The entries
        // below are therefore one representative size per tier, named the way
        // Google names the tier.
        //
        // NO vCPU FIELD, DELIBERATELY. Google does not publish a vCPU count
        // per Memorystore tier, so there is none here. `derive.ts` reads a
        // missing count as "nothing honest to say" rather than guessing, and
        // a made-up core count is exactly what AGENTS.md rules out.
        //
        // maxConnections is the published 65,000 connected clients per
        // instance, which Google states uniformly for Basic and Standard
        // tiers rather than per size.
        {
          name: 'M1 Basic, 4 GiB',
          memory: 4,
          memoryUnit: 'GiB',
          network: '10 Gbps minimum',
          maxConnections: 65000,
          // $0.049 per GiB hour in the M1 Basic tier, times 4 GiB.
          pricePerHour: 0.196,
          pricedOn: PRICED_ON,
          source:
            'https://cloud.google.com/memorystore/docs/redis/pricing and https://docs.cloud.google.com/memorystore/docs/redis/quotas',
        },
        {
          name: 'M2 Basic, 10 GiB',
          memory: 10,
          memoryUnit: 'GiB',
          network: '10 Gbps minimum',
          maxConnections: 65000,
          // $0.027 per GiB hour in the M2 Basic tier, times 10 GiB.
          pricePerHour: 0.27,
          pricedOn: PRICED_ON,
          source:
            'https://cloud.google.com/memorystore/docs/redis/pricing and https://docs.cloud.google.com/memorystore/docs/redis/quotas',
        },
        {
          name: 'M3 Basic, 35 GiB',
          memory: 35,
          memoryUnit: 'GiB',
          network: '10 Gbps minimum',
          maxConnections: 65000,
          // $0.023 per GiB hour in the M3 Basic tier, times 35 GiB.
          pricePerHour: 0.805,
          pricedOn: PRICED_ON,
          source:
            'https://cloud.google.com/memorystore/docs/redis/pricing and https://docs.cloud.google.com/memorystore/docs/redis/quotas',
        },
        {
          name: 'M2 Standard, 10 GiB',
          memory: 10,
          memoryUnit: 'GiB',
          network: '10 Gbps minimum',
          maxConnections: 65000,
          // $0.054 per GiB hour in the M2 Standard tier, times 10 GiB. The
          // Standard tier is the replicated, automatically failing-over one,
          // which is why it costs twice the Basic rate at the same size.
          pricePerHour: 0.54,
          pricedOn: PRICED_ON,
          source:
            'https://cloud.google.com/memorystore/docs/redis/pricing and https://docs.cloud.google.com/memorystore/docs/redis/quotas',
        },
      ],
    },

    queue: {
      product: 'Cloud Tasks',
      charges: [
        {
          meter: 'perMillion',
          label: 'API operations',
          perMillion: 0.4,
          unit: 'operations',
          note: 'Per million operations after the first million a month, which is not applied. A billable operation is an API call or a delivery attempt, so a task takes at least two (create and deliver) and counting one a request is a floor.',
          ...at('https://cloud.google.com/tasks/pricing'),
        },
      ],
      note: 'Cloud Tasks rather than Pub/Sub, because a queue in this sense has a named worker at the other end. Google draws the same line: with Cloud Tasks "a publisher specifies an endpoint where each message is to be delivered", while a Pub/Sub publisher needs to know nothing about its subscribers.',
    },

    worker: {
      product: 'Cloud Run jobs',
      note: 'A job runs its work and exits, which is what a background worker does. Google contrasts it with a Cloud Run service, which "listens for and serves requests". Cloud Run worker pools fit a queue consumer even better, but they are still in preview, so the stable answer is the one named here.',
    },

    cdn: {
      product: 'Cloud CDN',
      charges: [
        {
          meter: 'perGb',
          of: 'served',
          label: 'Cache data transfer out',
          perGb: 0.08,
          tiers: CDN_OUT_TIERS,
          note: 'To North America, in steps over the month: $0.08 a GiB for the first 10 TiB, $0.055 to 150 TiB, $0.03 to 1,000 TiB, $0.02 above. Cache fill, the data pulled from the origin, is not counted.',
          ...at('https://cloud.google.com/cdn/pricing'),
        },
        {
          meter: 'perMillion',
          label: 'Cache lookup requests',
          perMillion: 0.75,
          unit: 'lookups',
          note: '$0.0075 per 10,000 GET and HEAD requests.',
          ...at('https://cloud.google.com/cdn/pricing'),
        },
      ],
    },

    objectstore: {
      product: 'Cloud Storage',
      charges: [
        {
          meter: 'perGb',
          of: 'stored',
          label: 'Storage',
          perGb: 0.02,
          note: 'Standard storage in a single region, Iowa (us-central1).',
          ...at('https://cloud.google.com/storage/pricing'),
        },
        {
          meter: 'perMillion',
          share: 'reads',
          label: 'Class B operations',
          perMillion: 0.4,
          unit: 'reads',
          note: '$0.0004 per 1,000, flat namespace.',
          ...at('https://cloud.google.com/storage/pricing'),
        },
        {
          meter: 'perMillion',
          share: 'writes',
          label: 'Class A operations',
          perMillion: 5,
          unit: 'writes',
          note: '$0.005 per 1,000, flat namespace.',
          ...at('https://cloud.google.com/storage/pricing'),
        },
      ],
    },

    coldstorage: {
      product: 'Cloud Storage Archive class',
      short: 'Storage Archive',
      note: "Not a separate product. Archive is one of Cloud Storage's storage classes, alongside Rapid, Standard, Nearline and Coldline, and it carries a 365 day minimum storage duration.",
    },

    searchindex: {
      product: 'Agent Search',
      note: 'Google has no managed Elasticsearch or OpenSearch of its own, which is the honest answer for a student who wants a search index you operate. Agent Search is the first-party product for searching your own data, and it is a retrieval service rather than an inverted index. Its own docs list six former names, including Vertex AI Search and Enterprise Search, so expect older material to call it something else.',
    },

    timeseriesdb: {
      product: 'Bigtable',
      note: 'No dedicated time series database exists at Google. Bigtable is the usual home for the workload, and Google lists "time-series data, such as CPU and memory usage over time for multiple servers" among its uses, but it is a wide-column store rather than a time series product.',
    },

    graphdb: {
      product: 'Spanner Graph',
      note: 'A feature of Spanner rather than a standalone graph database, and it needs the Enterprise or Enterprise Plus edition. Google has nothing that corresponds to a dedicated graph service.',
    },

    vectordb: {
      product: 'Vector Search',
      note: 'The dedicated vector index, renamed from Matching Engine and still carrying that name in some client library classes. If the vectors live beside relational data, pgvector on Cloud SQL or AlloyDB is the other route and avoids running a second system.',
    },

    streambroker: {
      product: 'Managed Service for Apache Kafka',
      short: 'Managed Kafka',
      note: 'Real Kafka, run by Google, for when the lesson is specifically Kafka. Pub/Sub covers the same shape of problem without the Kafka API.',
    },

    pubsub: {
      product: 'Pub/Sub',
      metrics: {
        source: PUBSUB_METRICS_DOC,
        namespace: 'pubsub.googleapis.com',
        names: [
          {
            name: 'subscription/num_unacked_messages_by_region',
            reading:
              'Waiting in line: the backlog of unacknowledged messages. Google recommends the regional metric over the older global one.',
          },
          {
            name: 'subscription/oldest_unacked_message_age_by_region',
            reading:
              'How long the oldest message has waited, in seconds. Climbing while the backlog stays small points at messages that keep failing.',
          },
        ],
      },
      charges: [
        {
          meter: 'perGb',
          of: 'served',
          label: 'Throughput',
          perGb: 40 / 1024,
          note: "$40 per TiB of message data, from the simulator's request count and the size you assume. Publishing and each subscription delivery are billed separately, and a 1 KB minimum applies to each request; this counts the data once, so it is a floor.",
          ...at('https://cloud.google.com/pubsub/pricing'),
        },
      ],
      note: 'Written without a "Cloud" prefix. Publishers "trigger subscriber execution just by publishing an event", which is the distinction from Cloud Tasks.',
    },

    websocket: {
      product: 'Cloud Run',
      defaultSize: '1 vCPU, 512 MiB',
      sizes: CLOUD_RUN_SIZES,
      charges: CLOUD_RUN_CHARGES,
      metrics: {
        source: CLOUD_RUN_METRICS_DOC,
        namespace: 'run.googleapis.com',
        names: [
          {
            name: 'request_count',
            reading: 'Arriving: requests reaching the revision.',
          },
          {
            name: 'request_latencies',
            reading:
              'Typical and slower requests, in milliseconds, from reaching the container to leaving it. Container startup is not included.',
          },
          {
            name: 'container/instance_count',
            reading:
              'Instances that exist, by state active or idle: the fleet an autoscaler would show.',
          },
          {
            name: 'container/max_request_concurrencies',
            reading:
              'The most requests one instance served at once over a minute, the nearest thing to slots in use per instance.',
          },
        ],
      },
      note: 'Google sells no dedicated WebSocket product the way a gateway with a WebSocket mode would be. Cloud Run supports them "with no additional configuration required", holding a stream open for as long as the request timeout, up to 60 minutes.',
    },

    apigateway: {
      product: 'API Gateway',
      egress: {
        label: 'Internet data transfer out',
        perGb: 0.12,
        tiers: INTERNET_OUT_TIERS,
        note: 'Premium Tier to North America from Iowa (us-central1), in steps over the month: the first GiB free, $0.12 to 1,024 GiB, $0.11 to 10,240 GiB, $0.08 above (the total of every part that answers a client counts). Counted for the part that answers a client directly, at the request size you set.',
        ...at(NETWORK_PRICING),
      },
      charges: [
        {
          meter: 'perMillion',
          label: 'API calls',
          perMillion: 3,
          unit: 'calls',
          tiers: API_GATEWAY_CALL_TIERS,
          note: 'Per million calls: the first 2 million a month are free, $3 to a billion, $1.50 above.',
          ...at('https://cloud.google.com/api-gateway/pricing'),
        },
      ],
      note: 'The small, cheap one for putting an API in front of serverless backends. Apigee is the other product and is a full API management platform, which is a different scale of decision.',
    },

    lambda: {
      product: 'Cloud Run functions',
      defaultSize: '1 vCPU, 512 MiB',
      sizes: CLOUD_RUN_SIZES,
      charges: CLOUD_RUN_CHARGES,
      note: 'Renamed from Cloud Functions. Google folded the functions product into Cloud Run, so the name a student sees today is this one.',
    },

    cron: {
      product: 'Cloud Scheduler',
      charges: [
        {
          meter: 'month',
          label: 'Job',
          perMonth: 0.1,
          note: 'One job, $0.10 for each 31 days. The first three jobs on an account are free and not applied.',
          ...at('https://cloud.google.com/scheduler/pricing'),
        },
      ],
    },

    ratelimiter: {
      product: 'Google Cloud Armor',
      charges: [
        {
          meter: 'perMillion',
          label: 'Requests',
          perMillion: 0.75,
          unit: 'requests',
          note: 'Requests evaluated by a globally scoped security policy. The monthly fee for the policy and for each rule is not counted.',
          ...at('https://cloud.google.com/armor/pricing'),
        },
      ],
      note: 'Rate limiting is a policy on the load balancer edge rather than a component you place. Cloud Armor offers throttling to a configured threshold and rate-based bans.',
    },

    replica: {
      product: 'Cloud SQL read replica',
      metrics: {
        source: CLOUD_SQL_METRICS_DOC,
        namespace: 'cloudsql.googleapis.com',
        names: [
          {
            name: 'database/replication/replica_lag',
            reading:
              'How many seconds the replica is behind its primary. A negative value means replication is inactive.',
          },
        ],
      },
      note: 'Google recommends keeping direct read replicas to ten or fewer, and that is guidance rather than an enforced limit, so no number is stored here.',
    },

    shard: {
      product: 'Spanner',
      note: 'The closest thing to sharding you do not operate yourself. Spanner splits data automatically rather than asking you to choose a shard key the way a sharded Cloud SQL fleet would.',
    },

    edgecompute: {
      product: 'Service Extensions',
      note: 'Not a general edge runtime, so this is a partial match rather than an equivalent. Service Extensions run your own WebAssembly inside the load balancer, which suits rewriting a header and not hosting an application. The load balancer extensions are generally available; the Media CDN ones are still in preview.',
    },

    autoscaler: {
      product: 'Compute Engine managed instance group autoscaler',
      short: 'MIG autoscaler',
      note: 'An autoscaler on a managed instance group aims at a target, often CPU utilization, and adds or removes VMs to hold it. The initialization period, formerly the cool-down period and 60 seconds by default, is how long a new VM takes to start serving: during scale-out the autoscaler ignores usage from VMs still initializing, which is the lag the simulator shows after a scale-up. Scale-in is slower on purpose. It has its own stabilization period, 600 seconds by default, far longer than the few seconds the examples use.',
    },

    region: {
      product: 'Cloud DNS routing policies (failover)',
      short: 'Cloud DNS failover',
      note: 'Health-checked DNS sends queries to a backup target when the primary is unhealthy, so a cutover takes the time to detect the failure plus DNS caching, never zero. Google recommends a TTL of 30 to 60 seconds for failover. Cloud DNS also offers weighted round robin and geolocation policies; only failover is modelled. It stands in for Cloud SQL high availability as well: a standby in another zone takes over on its own, and the English documentation puts reconnecting at about 60 seconds, while another language edition says two to three minutes. High availability protects against losing a zone, not a region; a cross-region read replica is the recommended route for that.',
    },

    retryqueue: {
      product: 'Pub/Sub dead-letter topic',
      short: 'Pub/Sub dead-letter',
      note: 'A subscription with a dead-letter policy forwards a message after a set number of delivery attempts, 5 by default and up to 100. An attempt is counted for the first delivery and for every negative acknowledgement and every expired acknowledgement deadline, so the acknowledgement deadline plays the part of the visibility timeout: a consumer slower than it is handed the message again while the first attempt is still running. Dead-lettering is best effort, and the dead-letter topic needs a subscription of its own or the messages published to it are lost.',
      metrics: {
        source: PUBSUB_METRICS_DOC,
        namespace: 'pubsub.googleapis.com',
        names: [
          {
            name: 'subscription/dead_letter_message_count',
            reading:
              'The dead-letter shelf: messages published to the dead-letter topic.',
          },
          {
            name: 'subscription/oldest_unacked_message_age_by_region',
            reading: 'How long the oldest message has waited, in seconds.',
          },
        ],
      },
    },

    transcoder: {
      product: 'Transcoder API',
      charges: [
        {
          meter: 'perMinute',
          label: 'Minutes transcoded',
          perMinute: 0.03,
          note: 'HD, 1280x720 to 1920x1080, on demand. SD is $0.015 and UHD $0.06 a minute.',
          ...at('https://cloud.google.com/transcoder/pricing'),
        },
      ],
      // Sizing is not a choice here: the API bills by output minute and
      // exposes no machine to pick, so there are no sizes to list.
    },
  },
};
