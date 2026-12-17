import type { GbTier, MillionTier, Vendor } from './types';

/* ------------------------------------------------------------------ *
 * Microsoft Azure: published spec data.
 *
 * Every number in this file was copied from a Microsoft published page and
 * carries the URL it came from, so a reader can check it rather than trust
 * it. Where Microsoft publishes no figure for something, the field is
 * absent. A missing number is an honest gap; a plausible invented one is
 * the failure this file exists to avoid.
 *
 * The mapping from these specs to simulator behaviour is NOT in this file.
 * No vendor publishes how many concurrent requests an instance serves,
 * because that depends on what the software does. That derivation lives in
 * `derive.ts`, labelled as derived. See `types.ts` for why the two are kept
 * apart.
 *
 * Prices are pay-as-you-go in East US, Linux where the meter distinguishes
 * an operating system, read from the Azure Retail Prices API. That API is
 * the machine-readable form of the public pricing pages, so any price here
 * can be re-checked with one request to:
 *
 *   https://prices.azure.com/api/retail/prices
 *     ?$filter=armRegionName eq 'eastus' and priceType eq 'Consumption'
 *
 * CAVEATS a reader could otherwise misread as exact:
 *
 * - VM network bandwidth is not a guarantee. Azure calls it "expected"
 *   bandwidth, defines it as the maximum aggregated bandwidth across all
 *   NICs for all destinations, and states outright that upper limits are
 *   not guaranteed.
 * - VM IOPS is the VM's ceiling on remote disk traffic, not a property of
 *   any disk you attach. The disk has its own smaller limit and the lower
 *   of the two wins. Several sizes also burst above the listed figure for
 *   up to 30 minutes.
 * - Azure SQL Database publishes memory in GB, not GiB. It does not
 *   convert to the VM figures.
 * - Azure SQL Database prices are COMPUTE ONLY, billed per vCore hour.
 *   Storage and backup are separate meters, so this is not the whole bill.
 * - Azure SQL Database max concurrent sessions is 30,000 at every General
 *   Purpose size, so it does not distinguish one size from another. Max
 *   concurrent workers, which does vary, is the limit that bites first, so
 *   that is the number carried as `maxConnections` below.
 * - Azure SQL Database IO latency is published as a range (5-10 ms read,
 *   5-7 ms write) and called approximate and not guaranteed, so it is not
 *   carried here at all.
 * - Redis connection limits are ceilings for a lightly loaded cache.
 *   Microsoft warns that connection overhead plus client load can exhaust
 *   capacity before the limit is reached.
 * - Azure Managed Redis sizes above 350 GB are in preview.
 * - Prices exclude reserved capacity, spot and Azure Hybrid Benefit
 *   discounts. VM prices are the Linux meter; Windows costs more.
 * ------------------------------------------------------------------ */

/** ISO date every price below was read from the retail prices API. */
const PRICED_ON = '2026-08-28';

const VM_SPEC =
  'https://learn.microsoft.com/en-us/azure/virtual-machines/sizes/general-purpose/dsv5-series';

const SQL_SPEC =
  'https://learn.microsoft.com/en-us/azure/azure-sql/database/resource-limits-vcore-single-databases';

const REDIS_SPEC = 'https://learn.microsoft.com/en-us/azure/redis/overview';

/** Documentation pages the monitoring names below were read from. */
const LB_METRICS_DOC =
  'https://learn.microsoft.com/en-us/azure/load-balancer/monitor-load-balancer-reference';
const SQL_METRICS_DOC =
  'https://learn.microsoft.com/en-us/azure/azure-sql/database/monitoring-sql-database-azure-monitor-reference?view=azuresql';
const REDIS_METRICS_DOC =
  'https://learn.microsoft.com/en-us/azure/redis/monitor-cache-reference';
const FUNCTIONS_METRICS_DOC =
  'https://learn.microsoft.com/en-us/azure/azure-functions/monitor-functions-reference';

/**
 * The bill lines beyond a VM or database size, read from the Azure Retail
 * Prices API on the date below, East US, US dollars, the first tier, free
 * grants not applied.
 */
const CHARGES_PRICED_ON = '2026-12-16';
const retail = (filter: string) =>
  `https://prices.azure.com/api/retail/prices?currencyCode=USD&$filter=${encodeURIComponent(filter)}`;
/**
 * Standard data transfer out on the Microsoft global network, East US, from the
 * Azure Retail Prices API (read 2026-12-17): steps over the month's total.
 * Azure counts a GB as the page does; no conversion is made here.
 */
const INTERNET_OUT_TIERS: readonly GbTier[] = [
  { upToGb: 100, perGb: 0 },
  { upToGb: 10_335, perGb: 0.087 },
  { upToGb: 51_295, perGb: 0.083 },
  { upToGb: 153_695, perGb: 0.07 },
  { perGb: 0.05 },
];

const at = (filter: string) => ({
  pricedOn: CHARGES_PRICED_ON,
  source: retail(filter),
});
const SRC_FUNCTIONS =
  "serviceName eq 'Functions' and armRegionName eq 'eastus' and priceType eq 'Consumption'";
const SRC_LB = "serviceName eq 'Load Balancer' and armRegionName eq 'eastus'";
const SRC_SERVICE_BUS = "serviceName eq 'Service Bus' and armRegionName eq 'eastus'";
const SRC_EVENT_HUBS = "serviceName eq 'Event Hubs' and armRegionName eq 'eastus'";
const SRC_BLOB =
  "serviceName eq 'Storage' and armRegionName eq 'eastus' and skuName eq 'Hot LRS'";
const SRC_FRONT_DOOR =
  "serviceName eq 'Azure Front Door Service' and priceType eq 'Consumption' and skuName eq 'Standard'";
const SRC_COSMOS =
  "serviceName eq 'Azure Cosmos DB' and armRegionName eq 'eastus' and priceType eq 'Consumption'";
const SRC_BANDWIDTH =
  "serviceName eq 'Bandwidth' and armRegionName eq 'eastus' and priceType eq 'Consumption'";
/**
 * Prices that fall with the month's volume, from the Azure Retail Prices API
 * (read 2026-12-17; `tierMinimumUnits` is where each step starts): steps over
 * the month's total across every part that has the line.
 */
/** Front Door Standard data transfer out, Zone 1. */
const FRONT_DOOR_OUT_TIERS: readonly GbTier[] = [
  { upToGb: 10_000, perGb: 0.0825 },
  { upToGb: 50_000, perGb: 0.065002 },
  { upToGb: 150_000, perGb: 0.056001 },
  { upToGb: 500_000, perGb: 0.014083 },
  { upToGb: 1_000_000, perGb: 0.00693 },
  { upToGb: 5_000_000, perGb: 0.005742 },
  { perGb: 0.005404 },
];
/** Front Door Standard requests, Zone 1: $0.009 a 10,000 for the first 250 million, then less. */
const FRONT_DOOR_REQUEST_TIERS: readonly MillionTier[] = [
  { upToMillion: 250, perMillion: 0.9 },
  { upToMillion: 1_000, perMillion: 0.81 },
  { upToMillion: 5_000, perMillion: 0.729 },
  { perMillion: 0.6561 },
];
/** Blob storage, Hot LRS, East US. */
const BLOB_STORAGE_TIERS: readonly GbTier[] = [
  { upToGb: 51_200, perGb: 0.0208 },
  { upToGb: 512_000, perGb: 0.019968 },
  { perGb: 0.019136 },
];
/** Service Bus Standard messaging operations: the first 13 million are in the base unit. */
const SERVICE_BUS_OPERATION_TIERS: readonly MillionTier[] = [
  { upToMillion: 13, perMillion: 0 },
  { upToMillion: 100, perMillion: 0.8 },
  { upToMillion: 2_500, perMillion: 0.5 },
  { perMillion: 0.2 },
];

const SERVICE_BUS_CHARGES = [
  {
    meter: 'hour',
    label: 'Standard base unit',
    perHour: 0.013441,
    note: 'The Standard tier, $10 a month.',
    ...at(SRC_SERVICE_BUS),
  },
  {
    meter: 'perMillion',
    label: 'Messaging operations',
    perMillion: 0.8,
    tiers: SERVICE_BUS_OPERATION_TIERS,
    unit: 'operations',
    note: 'The rate from 13 million to 100 million a month; the first 13 million are included and not applied. A message takes several operations (send, receive, complete), so counting one is a floor.',
    ...at(SRC_SERVICE_BUS),
  },
] as const;

export const AZURE: Vendor = {
  id: 'azure',
  label: 'Microsoft Azure',
  region: 'East US',

  kinds: {
    client: {
      product: 'Azure Front Door',
      note: 'The client is a browser or a phone, which is not an Azure product at all. Front Door is the first Azure thing a request touches, so it stands in for the edge.',
    },

    lb: {
      product: 'Azure Load Balancer',
      short: 'Load Balancer',
      egress: {
        label: 'Internet data transfer out',
        perGb: 0.087,
        tiers: INTERNET_OUT_TIERS,
        note: 'Standard data transfer out on the Microsoft global network, from East US, in steps over the month: the first 100 GB free, then $0.087 down to $0.05 (the total of every part that answers a client counts). Counted for the part that answers a client directly, at the request size you set.',
        ...at(SRC_BANDWIDTH),
      },
      charges: [
        {
          meter: 'hour',
          label: 'Standard load balancer hours',
          perHour: 0.025,
          note: 'Includes the first five rules. Each further rule is $0.01 an hour and is not counted.',
          ...at(SRC_LB),
        },
        {
          meter: 'perGb',
          of: 'served',
          label: 'Data processed',
          perGb: 0.005,
          ...at(SRC_LB),
        },
      ],
      alsoSold: [
        {
          product: 'Azure Application Gateway',
          note: 'Reads HTTP and can route on the URL path, which the balancer here does not. Its Azure Monitor metrics include TotalRequests, FailedRequests, HealthyHostCount and UnhealthyHostCount, and on the v2 SKU FailedRequests counts 5xx responses from both the gateway and the backend.',
        },
      ],
      metrics: {
        source: LB_METRICS_DOC,
        namespace: 'Microsoft.Network/loadBalancers',
        names: [
          {
            name: 'DipAvailability',
            reading:
              'The health probe status: what the probe currently says about the backends. A dead backend stays healthy until the probe notices.',
          },
          {
            name: 'VipAvailability',
            reading:
              'Data path availability: whether the front end answers, probed from inside the region. No simulator reading matches it.',
          },
        ],
      },
      note: 'Azure splits load balancing in two. Load Balancer works at the TCP and UDP level; Application Gateway reads HTTP and can route on the URL path. Balancing traffic across identical servers is the Load Balancer job.',
    },

    /**
     * Dsv5, the general-purpose series. The published column headings are
     * "vCPUs (Qty.)", "Memory (GiB)", "Max Network Bandwidth (Mbps)" and
     * "Uncached Premium SSD IOPS". The network wording is carried verbatim
     * because Azure means expected, not guaranteed.
     */
    service: {
      product: 'Azure Virtual Machines',
      short: 'Virtual Machines',
      egress: {
        label: 'Internet data transfer out',
        perGb: 0.087,
        tiers: INTERNET_OUT_TIERS,
        note: 'Standard data transfer out on the Microsoft global network, from East US, in steps over the month: the first 100 GB free, then $0.087 down to $0.05 (the total of every part that answers a client counts). Counted for the part that answers a client directly, at the request size you set.',
        ...at(SRC_BANDWIDTH),
      },
      note: 'Virtual Machines is the size-and-price story a student can reason about. App Service and Container Apps run the same code with the machine hidden, which deploys more easily but hides the capacity number.',
      sizes: [
        {
          name: 'Standard_D2s_v5',
          vcpu: 2,
          memory: 8,
          memoryUnit: 'GiB',
          network: '12,500 Mbps max network bandwidth',
          maxIops: 3750,
          pricePerHour: 0.096,
          pricedOn: PRICED_ON,
          source: VM_SPEC,
        },
        {
          name: 'Standard_D4s_v5',
          vcpu: 4,
          memory: 16,
          memoryUnit: 'GiB',
          network: '12,500 Mbps max network bandwidth',
          maxIops: 6400,
          pricePerHour: 0.192,
          pricedOn: PRICED_ON,
          source: VM_SPEC,
        },
        {
          name: 'Standard_D8s_v5',
          vcpu: 8,
          memory: 32,
          memoryUnit: 'GiB',
          network: '12,500 Mbps max network bandwidth',
          maxIops: 12800,
          pricePerHour: 0.384,
          pricedOn: PRICED_ON,
          source: VM_SPEC,
        },
        {
          name: 'Standard_D16s_v5',
          vcpu: 16,
          memory: 64,
          memoryUnit: 'GiB',
          network: '12,500 Mbps max network bandwidth',
          maxIops: 25600,
          pricePerHour: 0.768,
          pricedOn: PRICED_ON,
          source: VM_SPEC,
        },
        {
          name: 'Standard_D32s_v5',
          vcpu: 32,
          memory: 128,
          memoryUnit: 'GiB',
          network: '16,000 Mbps max network bandwidth',
          maxIops: 51200,
          pricePerHour: 1.536,
          pricedOn: PRICED_ON,
          source: VM_SPEC,
        },
      ],
    },

    /**
     * Azure Managed Redis, Balanced tier: the 4:1 memory-to-vCPU ratio
     * Microsoft calls ideal for standard workloads.
     *
     * Microsoft keys the connection-limit table by size in GB and tier
     * rather than by SKU name, so the size on each row below is what lets
     * you find the right line in that table. Per-SKU vCPU counts are
     * published only inside an image, so they are not quoted.
     */
    cache: {
      product: 'Azure Managed Redis',
      short: 'Managed Redis',
      metrics: {
        source: REDIS_METRICS_DOC,
        namespace: 'Microsoft.Cache/redisEnterprise',
        names: [
          {
            name: 'Cache Hits',
            reading:
              'Successful key lookups in each reporting interval. A rate metric whose default aggregation changed from total to average.',
          },
          {
            name: 'Cache Misses',
            reading:
              'Failed key lookups. In a cache-aside design misses are expected, so a miss alone is not a fault.',
          },
          {
            name: 'Connected Clients',
            reading:
              'Client connections to the cache, reported as the maximum over each interval.',
          },
          {
            name: 'Evicted Keys',
            reading:
              'Items removed because the memory limit was reached. Memory is not modelled here.',
          },
        ],
      },
      note: 'Azure Cache for Redis is the name in most tutorials, but Microsoft has set its retirement for 30 September 2028 and blocks new creation for existing customers from 1 October 2026. New work goes to Azure Managed Redis.',
      sizes: [
        {
          name: 'B0 (Balanced, 0.5 GB)',
          memory: 0.5,
          memoryUnit: 'GB',
          maxConnections: 15000,
          pricePerHour: 0.016,
          pricedOn: PRICED_ON,
          source: REDIS_SPEC,
        },
        {
          name: 'B1 (Balanced, 1 GB)',
          memory: 1,
          memoryUnit: 'GB',
          maxConnections: 15000,
          pricePerHour: 0.032,
          pricedOn: PRICED_ON,
          source: REDIS_SPEC,
        },
        {
          name: 'B3 (Balanced, 3 GB)',
          memory: 3,
          memoryUnit: 'GB',
          maxConnections: 15000,
          pricePerHour: 0.065,
          pricedOn: PRICED_ON,
          source: REDIS_SPEC,
        },
        {
          name: 'B10 (Balanced, 12 GB)',
          memory: 12,
          memoryUnit: 'GB',
          maxConnections: 30000,
          pricePerHour: 0.315,
          pricedOn: PRICED_ON,
          source: REDIS_SPEC,
        },
        {
          name: 'B20 (Balanced, 24 GB)',
          memory: 24,
          memoryUnit: 'GB',
          maxConnections: 75000,
          pricePerHour: 0.629,
          pricedOn: PRICED_ON,
          source: REDIS_SPEC,
        },
      ],
    },

    /**
     * Azure SQL Database, General Purpose, provisioned compute,
     * standard-series (Gen5). East US bills 0.152217 USD per vCore hour and
     * the meter is exactly linear, so each price below is that rate times
     * the vCore count. `maxConnections` carries max concurrent WORKERS, not
     * sessions, because sessions are a flat 30,000 at every size.
     */
    db: {
      product: 'Azure SQL Database',
      short: 'SQL Database',
      alsoSold: [
        {
          product: 'Azure Cosmos DB',
          note: 'Throughput is bought in request units a second, provisioned or autoscaled. A request over the rate is refused with a 429, and one hot partition key can throttle a container that has headroom overall. The Sharded store is the box that behaves like it.',
        },
      ],
      metrics: {
        source: SQL_METRICS_DOC,
        namespace: 'Microsoft.Sql/servers/databases',
        names: [
          {
            name: 'cpu_percent',
            reading:
              'Busy, roughly: CPU as a share of the workload limit, where the simulator counts slots in use, not CPU. Microsoft notes performance can be noticeably affected between 70 and 100 percent.',
          },
          {
            name: 'connection_successful',
            reading:
              'Counts connections successfully established, not connections held open, so it is not the simulator reading of slots in use.',
          },
        ],
      },
      note: 'The managed relational database. Azure also sells Database for PostgreSQL and for MySQL, the same idea with a different engine. SQL Database is the one Azure documents most deeply and prices per vCore.',
      sizes: [
        {
          name: 'GP_Gen5_2',
          vcpu: 2,
          memory: 10.4,
          memoryUnit: 'GB',
          maxIops: 640,
          maxConnections: 200,
          pricePerHour: 0.304434,
          pricedOn: PRICED_ON,
          source: SQL_SPEC,
        },
        {
          name: 'GP_Gen5_4',
          vcpu: 4,
          memory: 20.8,
          memoryUnit: 'GB',
          maxIops: 1280,
          maxConnections: 400,
          pricePerHour: 0.608868,
          pricedOn: PRICED_ON,
          source: SQL_SPEC,
        },
        {
          name: 'GP_Gen5_8',
          vcpu: 8,
          memory: 41.5,
          memoryUnit: 'GB',
          maxIops: 2560,
          maxConnections: 800,
          pricePerHour: 1.217736,
          pricedOn: PRICED_ON,
          source: SQL_SPEC,
        },
        {
          name: 'GP_Gen5_16',
          vcpu: 16,
          memory: 83,
          memoryUnit: 'GB',
          maxIops: 5120,
          maxConnections: 1600,
          pricePerHour: 2.435472,
          pricedOn: PRICED_ON,
          source: SQL_SPEC,
        },
        {
          name: 'GP_Gen5_32',
          vcpu: 32,
          memory: 166.1,
          memoryUnit: 'GB',
          maxIops: 12800,
          maxConnections: 3000,
          pricePerHour: 4.870944,
          pricedOn: PRICED_ON,
          source: SQL_SPEC,
        },
      ],
    },

    queue: {
      product: 'Azure Service Bus queues',
      short: 'Service Bus queues',
      charges: SERVICE_BUS_CHARGES,
      note: 'Azure has two queue products. Storage queues are simpler and hold more data; Service Bus queues add what a job queue actually needs, including dead-lettering. Microsoft points work-queue designs at Service Bus.',
    },

    worker: {
      product: 'Azure Container Apps jobs',
      short: 'Container Apps jobs',
      note: 'A worker pulls from a queue and scales with queue depth, which Container Apps jobs do natively. The same loop runs on a Virtual Machine, but then the scaling is yours to write.',
    },

    cdn: {
      product: 'Azure Front Door',
      charges: [
        {
          meter: 'month',
          label: 'Base fee',
          perMonth: 35,
          note: 'Front Door Standard.',
          ...at(SRC_FRONT_DOOR),
        },
        {
          meter: 'perGb',
          of: 'served',
          label: 'Data transfer out',
          perGb: 0.0825,
          tiers: FRONT_DOOR_OUT_TIERS,
          note: 'Zone 1, which includes North America and Europe, in steps over the month: $0.0825 a GB for the first 10 TB, down to $0.0054 above 5 PB.',
          ...at(SRC_FRONT_DOOR),
        },
        {
          meter: 'perMillion',
          label: 'Requests',
          perMillion: 0.9,
          unit: 'requests',
          tiers: FRONT_DOOR_REQUEST_TIERS,
          note: 'Zone 1, $0.009 per 10,000 for the first 250 million a month, then less.',
          ...at(SRC_FRONT_DOOR),
        },
      ],
      note: 'Azure CDN Standard from Microsoft was folded into Front Door, so one product is both the global load balancer and the CDN.',
    },

    objectstore: {
      product: 'Azure Blob Storage (Hot tier)',
      short: 'Blob Storage',
      charges: [
        {
          meter: 'perGb',
          of: 'stored',
          label: 'Storage',
          perGb: 0.0208,
          tiers: BLOB_STORAGE_TIERS,
          note: 'Hot tier, locally redundant, in steps over the month: $0.0208 a GB for the first 50 TB, then $0.019968 to 500 TB, then $0.019136.',
          ...at(SRC_BLOB),
        },
        {
          meter: 'perMillion',
          share: 'reads',
          label: 'Read operations',
          perMillion: 0.4,
          unit: 'reads',
          note: '$0.004 per 10,000.',
          ...at(SRC_BLOB),
        },
        {
          meter: 'perMillion',
          share: 'writes',
          label: 'Write operations',
          perMillion: 5,
          unit: 'writes',
          note: '$0.05 per 10,000.',
          ...at(SRC_BLOB),
        },
      ],
      note: 'Blob Storage is one product with several access tiers. Hot is the tier for data read often, which is what object storage usually means. Cool, Cold and Archive are the same blobs priced for data read rarely.',
    },

    searchindex: {
      product: 'Azure AI Search',
      short: 'AI Search',
      note: 'Formerly Azure Cognitive Search. Same service, renamed.',
    },

    timeseriesdb: {
      product: 'Azure Data Explorer',
      short: 'Data Explorer',
      note: 'Azure Time Series Insights was retired and this is where its workload went. Data Explorer is built for timestamped append-heavy data and queries it with KQL.',
    },

    graphdb: {
      product: 'Azure Cosmos DB for Apache Gremlin',
      short: 'Cosmos DB Gremlin',
      note: 'Cosmos DB is one database with several APIs. Picking the Gremlin API at creation time is what makes an account a graph database.',
    },

    coldstorage: {
      product: 'Azure Blob Storage (Archive tier)',
      short: 'Blob Archive',
      note: 'The same blobs as object storage, in the tier priced for data almost never read. Reading from Archive means rehydrating first, which takes hours, so it behaves like a different product.',
    },

    vectordb: {
      product: 'Azure AI Search',
      short: 'AI Search',
      note: 'Azure has no standalone vector database. Vector search is a feature added to existing products: AI Search indexes vectors alongside text, Cosmos DB stores them next to documents. AI Search is the one built for retrieval.',
    },

    streambroker: {
      product: 'Azure Event Hubs',
      short: 'Event Hubs',
      charges: [
        {
          meter: 'unitHour',
          label: 'Throughput units',
          perHour: 0.03,
          units: { perRps: 1000 },
          note: 'Standard tier. A unit takes 1 MB a second or 1,000 events a second in; units are counted here from the events alone.',
          ...at(SRC_EVENT_HUBS),
        },
        {
          meter: 'perMillion',
          label: 'Ingress events',
          perMillion: 0.028,
          unit: 'events',
          ...at(SRC_EVENT_HUBS),
        },
      ],
      note: 'The partitioned append-only log, the same shape as Kafka. Event Hubs speaks the Kafka protocol, so Kafka clients connect unchanged.',
    },

    pubsub: {
      product: 'Azure Service Bus topics',
      short: 'Service Bus topics',
      charges: SERVICE_BUS_CHARGES,
      note: 'Fan-out to independent subscribers. Event Grid also fans out but is built for reacting to Azure resource events; topics are the general publish and subscribe primitive for your own messages.',
    },

    websocket: {
      product: 'Azure Web PubSub',
      short: 'Web PubSub',
      note: 'Azure has two. SignalR Service carries the SignalR protocol and its client libraries; Web PubSub is plain WebSocket with no framework attached.',
    },

    apigateway: {
      product: 'Azure API Management',
      short: 'API Management',
    },

    lambda: {
      product: 'Azure Functions',
      short: 'Functions',
      defaultSize: '128 MB',
      sizes: [128, 256, 512, 1024, 1536].map((mb) => ({
        name: `${mb} MB`,
        memory: mb / 1024,
        memoryUnit: 'GiB' as const,
        source:
          'https://learn.microsoft.com/en-us/azure/azure-functions/functions-scale',
      })),
      charges: [
        {
          meter: 'busy',
          label: 'Execution time',
          perGbSecond: 0.000016,
          sharedBy: 100,
          note: 'Consumption plan. Billed on the memory of the process, rounded up to the next 128 MB, for the time it runs, with concurrent executions in one instance counted together; an instance takes up to 100 HTTP requests at once, the default. The memory you choose here stands in for what it uses. The first 400,000 GB-seconds a month are free and not applied.',
          ...at(SRC_FUNCTIONS),
        },
        {
          meter: 'perMillion',
          label: 'Executions',
          perMillion: 0.2,
          unit: 'executions',
          note: 'The first million a month are free and not applied.',
          ...at(SRC_FUNCTIONS),
        },
      ],
      metrics: {
        source: FUNCTIONS_METRICS_DOC,
        namespace: 'Microsoft.Web/sites',
        names: [
          {
            name: 'FunctionExecutionCount',
            reading: 'Completed work: how many times the functions ran.',
          },
          {
            name: 'FunctionExecutionUnits',
            reading:
              'Execution time and memory together, in megabyte milliseconds. The simulator has no memory size, so it has no matching reading.',
          },
        ],
      },
    },

    cron: {
      product: 'Azure Functions timer trigger',
      short: 'Functions timer',
      note: 'Azure has no separate scheduler product. A scheduled job is an ordinary Function with a timer trigger and a cron expression.',
    },

    ratelimiter: {
      product: 'Azure API Management rate-limit policy',
      short: 'API Management limit',
      note: 'Not a product you buy. Rate limiting is a policy attached to an API Management API, or a rule in Front Door WAF to do it at the edge instead.',
    },

    replica: {
      product: 'Azure SQL Database geo-replica',
      short: 'SQL geo-replica',
      note: 'Which feature depends on the goal: active geo-replication for a readable copy in another region, or the read scale-out replica included in Business Critical and Hyperscale for spreading read load.',
    },

    shard: {
      product: 'Azure Cosmos DB physical partition',
      charges: [
        {
          meter: 'perMillion',
          share: 'reads',
          label: 'Read request units',
          perMillion: 0.25,
          unit: 'read units',
          unitKb: 10,
          note: 'Serverless, $0.25 per million request units. A point read costs 1 unit for a 1 KB item and 10 for a 100 KB one, which this counts as one unit for each 10 KB, at least one.',
          ...at(SRC_COSMOS),
        },
        {
          meter: 'perMillion',
          share: 'writes',
          label: 'Write request units',
          perMillion: 1.375,
          unit: 'writes of 1 KB',
          note: 'Serverless, $0.25 per million request units at about 5.5 for inserting a 1 KB item without indexing. This is a floor: a larger item, default indexing and a replace (twice an insert) all cost more.',
          ...at(SRC_COSMOS),
        },
        {
          meter: 'perGb',
          of: 'stored',
          label: 'Storage',
          perGb: 0.25,
          ...at(SRC_COSMOS),
        },
      ],
      short: 'Cosmos DB partition',
      note: 'Azure has no sharding product. Cosmos DB shards for you once you pick a partition key. For Azure SQL Database, sharding is something you build, with Elastic Database tools as a helper library.',
    },

    autoscaler: {
      product: 'Virtual Machine Scale Sets autoscale',
      short: 'VMSS autoscale',
      note: "Autoscale adds and removes instances by rule. Each rule has its own cooldown and is checked on its own: a rule cannot fire again until its cooldown has passed. When rules disagree it scales in conservatively and removes the fewest instances. Instances are spread over the chosen zones on a best-effort basis unless zone balancing is enforced, and a scale set does not fail over between zones, so recovery after a zone outage is the builder's to arrange; a CPU rule can add instances in the zones that remain.",
    },

    region: {
      product: 'Azure Traffic Manager (priority routing)',
      short: 'Traffic Manager failover',
      note: "Priority routing returns the first available endpoint and moves to the next when one is degraded, so a cutover takes the time to notice plus DNS caching, never zero. Microsoft's own example probes every 30 seconds and tolerates three failures, the profile's DNS TTL is a setting (its pages differ on the default), and it fails back by itself unless told not to. It stands in for Azure SQL Database zone redundancy as well: the platform fails a zone-redundant database over on its own, with typical downtime under 30 seconds and no data lost according to Microsoft's business continuity table. Losing a region needs geo-replication or a failover group, and that replication is asynchronous, so data can be lost.",
    },

    retryqueue: {
      product: 'Azure Service Bus dead-letter queue',
      short: 'Service Bus dead-letter',
      note: 'A queue moves a message to its dead-letter queue after a set number of deliveries, 10 by default. The count goes up each time a message received in peek-lock mode is not completed before its lock expires, and the lock lasts one minute by default and at most five, so the lock duration plays the part of the visibility timeout: work slower than it is handed out again while the first attempt is still running.',
    },

    edgecompute: {
      product: 'Azure Front Door rules engine',
      short: 'Front Door rules',
      note: 'Azure has no real equivalent of Cloudflare Workers. The rules engine rewrites and routes at the point of presence but does not run arbitrary code. IoT Edge is unrelated: it runs containers on hardware you own.',
    },

    // No `transcoder` entry. Azure Media Services was retired on 30 June
    // 2024 and Microsoft directs customers to third-party partners for
    // encoding rather than to any replacement Azure product. Omitting the
    // kind makes the lookup fall back to the generic name, which is the
    // honest answer. Naming some unrelated service here would not be.
    // https://learn.microsoft.com/en-us/previous-versions/azure/media-services/latest/azure-media-services-retirement
  },
};
