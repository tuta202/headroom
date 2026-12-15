# Contributing to Headroom

Headroom is a teaching tool, so the bar for a change is not only "does it work" but "does it help
someone understand how a system behaves under load".

## Before you start

- A small, obvious fix: send the pull request.
- A new component, an example, or anything in the engine: open an issue first and describe the
  approach. Read `AGENTS.md`, which holds the standards this codebase follows.

## Getting set up

You need Node 22 or newer.

```bash
git clone https://github.com/tuta202/headroom.git
cd headroom
npm install
npm run dev
```

Run the checks before you push:

```bash
npm run typecheck
npm run lint
npm run format:check
npm run test
```

The whole suite takes several minutes. One file, `verifyReadYourWrite`, can pass the default
timeout on a loaded machine; run it alone before suspecting it.

## What makes a good change

- Numbers the simulator shows are measured, never approximated.
- A behaviour comes with a test that proves it. Paste the real output in the pull request.
- Copy is plain language for a student who has not taken a queueing course.

## Origin

Headroom is built on [Breakscale](https://github.com/workersio/breakscale) (MIT). Changes to the
original engine that are not specific to this project are worth sending upstream too.
