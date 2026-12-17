# Headroom

Build a system out of parts, push traffic through it, and see how much it can bear and where it
breaks. Then take an availability zone away and see what is left.

Headroom runs entirely in your browser. There is no account, no backend and no server to set up.
Every number it shows is measured from a discrete-event simulation of real queues and slots, not
computed from a formula.

![Zone a is down: every request fails, the load balancer still sends traffic to it](docs/zone-down.png)

A few seconds after the crash the health check has not noticed yet. Later the balancer skips the dead
zone and zone b carries everything:

![Zone b carries the whole load, no requests failing](docs/zone-recovered.png)

> **Origin.** Headroom is built on [Breakscale](https://github.com/workersio/breakscale) (MIT,
> Copyright (c) 2026 Breakscale contributors), taken at commit `bcb226d`. The simulator engine,
> the 33 component types and most of the examples are theirs. This project takes it towards AWS
> style architectures: load balancers that notice dead servers, availability zones, and standbys.
> See [LICENSE](LICENSE).

## What is here

**From Breakscale** (see its repository for the full picture):

- A canvas with 33 component types: load balancers, services, databases, replicas, caches, queues,
  streams, CDNs, rate limiters, circuit breakers, autoscalers and more.
- Latency percentiles measured from real request latencies, queues that fill, retries that
  amplify, deterministic runs for a given seed.
- Fault injection on any part or connection, a search that tries to break your design, and
  correctness checks for lost writes, stale reads and double charges.
- Six real outages to replay and fix, a glossary of 131 terms, and a guided path.
- A vendor mode that names parts as AWS, Google Cloud or Azure products, with published sizes and
  prices (AWS prices read from the AWS Price List API on the date shown).

**Added in Headroom:**

- **Load balancer health checks.** A balancer keeps sending requests to a dead server until its
  health check notices, then skips it, and takes it back when it recovers. A dead server looks idle,
  so a least-loaded balancer picks it for every request until then, not for half of them.
- **Availability zones.** A section on the canvas is a zone. Select one and take it down: every
  component inside it crashes at once (clients excluded).
- **How much can it bear.** One button plays the design at rising load until it stops meeting an
  objective you set (default: the slowest 1 in 100 under 300ms, under 1% failing), then does it
  again with each zone down. It reports the most load it takes, the headroom over what it is
  offered, the part that gave out first, and what is left with a zone gone. On the two zone
  example that is about 600 requests a second with both zones up and about 410 with either down,
  which is one server's worth. With a cloud chosen it also prices the design, per 1,000 requests a
  second it can take and per 1,000 it can still take with a zone down, and you can pin a result to
  see what a change costs against what it buys. With a cloud chosen, the strip at the bottom left
  of the canvas also shows what the design costs at the load now, a month and per million
  requests and what the run has cost so far, so you see the price move as you change the load or
  the design.
- **Three AWS reference examples.** `A three tier web app on AWS` (CloudFront, a load balancer,
  a server and a Multi-AZ database in each of two zones, ElastiCache in front of the database):
  losing a server costs about 60 in 100 requests for 20 seconds, losing the primary database about
  12 in 100 for 30, because the cache keeps answering. `A serverless API on AWS` (API Gateway,
  Lambda, DynamoDB): at 1,200 requests a second a concurrency limit of 30 refuses about a third
  while the table is a quarter busy, and 60 clears it. `A canary release on AWS` weights 95 requests to the current version
  and 5 to the new one: a glitching new version fails about 2.5 in 100, against 49 in 100 if it had
  taken all the traffic.
- **Slow, not only dead.** The capacity report also plays a database, cache or store at the end of a
  path three times slower, which is how most outages start, and says what it still carries. If a
  client's traffic follows a daily cycle or a spike, it says what the pattern peaks at and
  whether the design carries the peak, and what a month costs at the average of the cycle.
- **A whole region, and a link that comes and goes.** A section that holds other sections, or is
  named a region, is lost with everything inside it, and the report says what is left and how
  long requests fail until a switch notices. A link between tiers can also drop for one second
  in every ten; the report plays that at the load offered now and says how much of it the design
  absorbs, since a retry or a second path is exactly what that tests.
- **What gives out first, and what more of it buys.** The report names the part that gave out at the
  load that missed, in every case (all up, a zone or a region lost). One button gives that part more
  copies of itself (instances doubled, a replica added) and plays the design again, so the new limit is
  measured, not worked out; on AWS, Azure or Google it adds what that costs a month at the load offered
  now and per extra 1,000 rps, and names what gives out next. A part with no count (a queue) is said to
  have none. Both go into the Markdown.
- **Recipes: how to wire it.** For someone who does not yet know that an autoscaler is joined to what
  it resizes by a line that carries no requests, or that a cache goes between a server and its
  database. Eight patterns (autoscaling, read replicas, cache-aside, queue and worker, rate limiter,
  CDN, two zones, circuit breaker), each with the steps by hand, what to watch and what it does not
  fix. "Build it for me" makes the change on your own design: it adds to what is there, keeps your
  settings, and is one undo. Every recipe is built on a design and played in the simulator in its
  tests, so its text cannot promise what the engine does not do. The review now also flags an
  autoscaler joined to nothing (or to a part with no copies to add) and a queue nothing reads, and
  links to the recipe. Reach it from the menu, the command palette, the empty canvas, the first-visit
  card and the review.
- **Take it with you.** From the capacity report: the design, how much it bears in each case and
  what it costs as Markdown for a design document, and for AWS a Terraform sketch (one resource a
  part, sized as priced). The sketch parses as Terraform, but it has not been planned or applied
  against AWS and leaves subnets, roles and wiring as variables, so it is a starting point.
- **The challenge of the week.** Everyone gets the same brief in the same week, worked out from the
  week's own name with no server: a load to carry, a zone to survive, sometimes a slow dependency,
  and a budget. A score out of 100 comes from the capacity report, with a line to paste next to
  someone else's. The brief asks for a design you build: no shipped example is made to earn full
  marks every week.
- **Checked against the maths.** On one tier the simulation agrees with the queueing results (M/M/c,
  and M/D/c by approximation) to within a few percent, and a test holds it there:
  [docs/calibration.md](docs/calibration.md). The capacity report lists what the model leaves out.
- **What it costs, beyond the hours.** With a cloud chosen, the cost covers every way the three
  clouds bill, not only instance hours: a flat rate a request (Lambda requests, API Gateway, SQS,
  SNS), running time (Lambda GB-seconds, Cloud Run vCPU and memory seconds, Azure Functions
  GB-seconds, at a memory size you pick), fixed hours and units by the hour (a load balancer, a
  Kinesis shard, Event Hubs throughput units), units a request is more than one of (DynamoDB
  read and write units, Kinesis payload units), and data moved or kept (CloudFront transfer, a
  bucket's storage and its GET and PUT requests, load balancer capacity units, Pub/Sub). Rates
  are each vendor's own, read from the AWS Price List API, the Azure Retail Prices API and Google's
  pricing pages (dates in the data files). Where a price falls with the month's volume (internet
  and CDN transfer, storage, requests on SQS, SNS, API Gateway, Route 53, Cloud CDN, Front Door and
  Service Bus) it is billed in steps over the month's total across every part, with the free first
  steps a vendor publishes in them; allowances published apart from the steps are not applied. The simulator does not
  model how big a request is or how much a store holds, so **Settings has four assumptions**
  (request size, data per store, share of reads, length of a media job), with defaults you can see; a figure that rests
  on one is marked `~` and the total says "about". A part can have its own request size, data
  held, share of reads and job length in the inspector, and the figures travel in the share link.
  Cloud Run and Azure Functions are billed for the time any request on an instance runs, not for
  each one (80 and 100 requests an instance, the documented defaults). Also priced: OpenSearch
  by the instance hour, MediaConvert and Transcoder by the minute, Cloud Storage and CDN, Azure
  Front Door and Cosmos DB, and the data a part sends to the internet, billed to the part a
  client connects to. The per-1,000-rps figures in the capacity report price the design at the
  load it can take. What is still not priced is listed as not counted, never guessed: for
  example the several operations a queued message takes (counted as one, a floor), cache fill, traffic
  between parts and between zones, backups, and anything on a provider this does not cover.
- **CloudWatch names.** In AWS mode the inspector lists the monitoring names AWS documents for a
  component (`Throttles`, `ApproximateAgeOfOldestMessage`, `HealthyHostCount` and so on) beside the
  reading the simulator shows, and says where the two differ. Names are only given for products
  whose documentation was read.
- **Design review.** Menu or Ctrl+K, "Review the design": a read of how the parts are wired, in
  the terms of the Well-Architected reliability and performance pillars. It names a database or
  server that is one failure away from zero, a balancer whose health check is off or slow, a
  standby smaller than its primary, an autoscaler with no room, and a queue with no dead-letter
  queue. It runs nothing, so it is the other half of "Can you break it?", and it says what it does
  not check (security, cost, sizing against load). Regional managed services are not reported as
  single points of failure.
- **Google Cloud.** Choosing Google in Settings now names the autoscaler, the region switch and
  the dead-letter queue, lists the other products that fit each box (Cloud Run, GKE Autopilot,
  AlloyDB, Firestore, BigQuery), and gives the Cloud Monitoring names Google documents beside the
  simulator readings. `A three tier web app on Google Cloud` uses the 60 second Cloud SQL failover
  gap Google's documentation gives: about 12 in 100 requests fail for 60 seconds when the primary
  is lost, because the cache keeps answering. Its hardware prices were read on
  2026-08-28 and are not refreshed; Cloud Run, load balancing, Tasks, Pub/Sub, API Gateway and
  Scheduler are priced as of 2026-12-16.
- **Azure.** Choosing Azure in Settings now names the autoscaler (Virtual Machine Scale Sets),
  the region switch (Traffic Manager and a zone-redundant SQL Database) and the dead-letter queue
  (Service Bus), gives Azure Monitor names for the balancer, SQL Database, Managed Redis and
  Functions, and lists Application Gateway and Cosmos DB beside the boxes they fit.
  `A three tier web app on Azure` uses the under 30 second failover Microsoft documents for a
  zone-redundant database. Its hardware prices were read on 2026-08-28; Functions, the load
  balancer, Service Bus, Event Hubs and Blob Storage are priced as of 2026-12-16.
- **Two zone examples.** `Two availability zones` (a balancer in front of a server per zone) and
  `A Multi-AZ database` (a primary, a standby and a switch with a failover gap).
- **Five challenges**, each pinned by a test that fails as handed over and passes with the
  change its lesson names:
  - _Survive a zone_: shorten the health check so a dead zone stops taking requests.
  - _Size the zone that is left_: each zone has to carry the whole load.
  - _Fail over the database_: a standby has to be as big as the primary it replaces.
  - _Raise the ceiling_: an Auto Scaling group stops at its maximum, so a faster autoscaler does
    not help when the load needs more machines than it is allowed.
  - _Messages that come back_: a queue timeout shorter than the work hands every message out
    again, and each lands in the dead-letter queue though nothing is failing. Judged on a new goal,
    messages set aside inside the window.
- **AWS names** for the autoscaler (EC2 Auto Scaling), the region switch (Route 53 failover, and
  the Multi-AZ standby), and the retry queue (SQS dead-letter queue).
- **DynamoDB and Aurora.** The sharded store is named DynamoDB, with its published per-partition
  ceiling (3,000 read and 1,000 write units a second) in the note. The database and the read
  replica list Aurora beside RDS, with the cluster shape and typical failover AWS publishes.

## Run it

You need Node 22 or newer.

```bash
npm install
npm run dev
```

Open the app, choose the example `Two availability zones`, click the frame labelled
`Availability zone a`, and press `Take the zone down`. Every request fails until the health check
notices, then the other zone carries it.

```bash
npm run typecheck
npm run lint
npm run test      # several minutes
npm run build
```

## What it does not do

- It is a model, not AWS. A server's capacity is derived from slots and service time; the vendor
  sizes name real instance types but do not make the simulator behave like that hardware.
- No VPC, subnet, security group or IAM modelling. Those are not about load.
- SQS and SNS are modelled by their behaviour under load (queues, redelivery, a dead-letter
  shelf), not by every feature. There is no FIFO queue, long polling, or SNS filter policy.
  A consumer slower than the queue's timeout is redelivered, which is the visibility timeout
  failure; that is a measured behaviour of the existing retry queue, not a separate setting.
- Database failover is a switch with a configurable gap, not a replication protocol.
- The limit is for steady load at one seed, not for bursts (a daily pattern or a spike is reported by
  its peak, not searched), and the search stops within a few percent. A zone loss is played from the start and given time for the balancers to notice, so it
  measures the design after it has recovered; the gap before that is reported from the settings,
  not measured. A part with no instance size chosen is priced at the smallest size with at least
  as many slots (one slot to a vCPU), or as copies of the largest, and the report says so. The
  slots in the examples are for teaching and are not tied to a real instance, so the dollar
  figure for an example is an illustration; choose sizes in the inspector for one you mean.
- DynamoDB's provisioned and on-demand capacity, adaptive capacity and throttling errors are not
  modelled: a shard is a partition with a fixed number of slots. A replica does not take over from
  a failed primary, so Aurora's replica failover is described, not simulated.

## Roadmap

- More SAA style briefs: decoupling with a queue, caching in front of RDS, and read replicas
  against a Multi-AZ standby.
- Visibility timeout, FIFO and filter policies if they turn out to matter for the questions people
  ask.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## License

MIT. Copyright (c) 2026 Breakscale contributors and tuta202. See [LICENSE](LICENSE).
