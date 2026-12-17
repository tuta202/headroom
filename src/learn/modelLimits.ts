/* ==========================================================================
   What the model does not do.

   Stated once, here, so the capacity report and the docs say the same thing.
   Each line was checked against the engine and the price data when it was
   written; a line that stops being true should be changed, not softened.
   ========================================================================== */

export interface ModelLimit {
  title: string;
  text: string;
}

/** What a figure from the simulation can and cannot be trusted for. */
export const MODEL_LIMITS: readonly ModelLimit[] = [
  {
    title: 'It is a model of queues, not of machines',
    text: 'A part has slots and a service time with a spread you set. There is no CPU, memory or garbage collector behind them, so nothing slows down because a heap filled or a neighbour got busy. A pause or a slow part is something you inject, not something that emerges.',
  },
  {
    title: 'A size becomes capacity by a rule of ours',
    text: 'A vendor publishes vCPUs and memory, not requests per second. How a size becomes slots and a service time is our own mapping, labelled as derived wherever it shows. Set the knobs yourself to match your software.',
  },
  {
    title: 'The size of a request is not simulated',
    text: 'The engine does not know how many bytes a request carries. Data, storage and billed units come from the assumptions you state in Settings, so cost lines that rest on them are marked approximate.',
  },
  {
    title: 'Links have delay and loss, not bandwidth',
    text: 'A connection can add latency and drop requests. Its bandwidth is declared in the data model but not used, so a saturated link does not slow anything.',
  },
  {
    title: 'The limit is for steady load',
    text: 'The most it takes is found by playing a constant load, with random arrivals, at rising rates. A daily cycle or a spike is not played in the search: the report works out what the pattern peaks at and says whether the limit reaches it. To see a pattern play out, run it on the canvas. Real traffic is rarely this tidy.',
  },
  {
    title: 'The theory checks out on one tier, and only there',
    text: 'On a single tier the simulation agrees with the standard queueing results: within about 2% at moderate load, and within a few percent on average at high load, where one short run can be off by 10%, because waits there have a long tail (docs/calibration.md). That says the queues are right. It does not say a real system behaves like them.',
  },
  {
    title: 'Prices are list prices, in one region, on one date',
    text: "On-demand rates read from each vendor on the date shown. Internet data transfer, a CDN's transfer, storage and the per-request prices are in steps over the month where the price list has them, with the free first steps a vendor publishes in them (Azure's first 100 GB of transfer and 13 million Service Bus operations, Google's first GiB of transfer and 2 million API Gateway calls, SNS's first million publishes, DynamoDB's first 25 GB); AWS publishes its 100 GB data transfer allowance apart from the steps, and it is not applied. A function's running time is not in steps: Lambda's falls only past 6 billion GB-seconds a month. Other free allowances, committed-use and savings plans, support, taxes, traffic between parts and between regions are not in the total unless a line says so.",
  },
];
