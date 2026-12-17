# Does the simulator agree with the maths?

Every number Headroom shows is measured from a simulation. For one small case the
answer is known exactly, so the engine can be checked against it: one client, one
service with `c` slots, Poisson arrivals, no failures, a queue deep enough that nothing
is shed. The harness is `src/learn/calibration.ts`; `src/learn/calibration.test.ts`
fails if the engine moves outside the tolerances below.

The client never gives up (a deadline drops the slowest requests from the mean and
lowers it), each run is 20 simulated minutes after 30 s of warm-up, and the figure is the
mean of seeds 1, 2 and 3.

The theory is the mean time a request spends in the system (waiting plus being served):

- exponential service (`serviceCv` 1): the M/M/c result, from Erlang C. Exact.
- fixed service time (`serviceCv` 0): the Allen-Cunneen approximation for M/G/c.
  An approximation, so a little less certain than the first.

| Slots | Service | Busy | Service time | Mean of 3 | Theory | Difference | Single seeds    |
| ----: | ------: | ---: | :----------- | --------: | -----: | ---------: | :-------------- |
|     1 |   50 ms | 50 % | exponential  |   99.1 ms |  100.0 |      -0.9% | -2.2% to +0.3%  |
|     1 |   50 ms | 50 % | fixed        |   75.2 ms |   75.0 |      +0.3% | -0.4% to +0.8%  |
|     1 |   50 ms | 80 % | exponential  |  236.1 ms |  250.0 |      -5.6% | -11.1% to +0.5% |
|     1 |   50 ms | 80 % | fixed        |  148.4 ms |  150.0 |      -1.1% | -3.0% to +2.6%  |
|     4 |   50 ms | 70 % | exponential  |   67.5 ms |   67.9 |      -0.6% | -1.2% to -0.3%  |
|     4 |   50 ms | 70 % | fixed        |   59.3 ms |   58.9 |      +0.6% | +0.2% to +1.2%  |
|     4 |   50 ms | 90 % | exponential  |  151.2 ms |  148.5 |      +1.8% | -5.9% to +11.5% |
|     4 |   50 ms | 90 % | fixed        |   99.6 ms |   99.2 |      +0.4% | -0.2% to +1.6%  |
|    16 |  100 ms | 85 % | exponential  |  117.9 ms |  118.1 |      -0.1% | -1.9% to +1.2%  |
|    16 |  100 ms | 85 % | fixed        |  109.8 ms |  109.0 |      +0.7% | +0.1% to +1.1%  |

(In the table the columns are slots, service time, busy share, service time spread, then
the mean of the three seeds, the theory, how far apart they are, and the range of the
three single runs against theory.)

The test allows 8% on the mean of the three for exponential service and 5% for fixed.
The worst mean is one slot at 80% busy, 5.6% under theory: inside the tolerance, with the
three seeds spread from -11.1% to +0.5%.

**One seed is not enough for a heavily loaded server.** The wait of a request at 80% or 90%
busy has a long tail, so even 20 simulated minutes leave a single seed up to about 11% from
the theory either way (see "Single seeds"). A single run that disagrees with theory by 10%
at high load is noise, not a fault in the engine.

**A client deadline lowers the figure.** With the default 1 s deadline, one slot at 80% busy
averaged 225.9 ms against 236.1 ms with none (seeds 1 to 3): about 4% lower, and 9.6% under
theory, because the requests that waited longest are counted as failures and left out of
the mean. That is the client giving up, not the queue being wrong.

Two more results the test holds:

- **Throughput never exceeds what the slots allow.** Four slots at 50 ms finish 80 a
  second. Offered 96 (120% busy) with a short queue, the service finishes 80 and sheds the
  rest.
- **A deep queue turns overload into collapse.** The same overload with a queue that
  never fills makes the line grow without end. Every request waits longer than the
  client's 1 s deadline, so more than 90% of requests count as failed even though the
  service is working flat out. This is the textbook reason to shed load early.

## What this does not show

That the simulator matches a real system. It shows the queues are right. Where the
model stops (no CPU or memory, no bandwidth, request size not simulated, steady load for
the limit) is listed in the app, under "What this model does not do" in the capacity
report, from `src/learn/modelLimits.ts`.
