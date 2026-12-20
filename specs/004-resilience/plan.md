# Plan: Resilience
State machine in `src/run/state.ts` (sum type: Pending, Running{step, since}, Done, Crashed{step, count}); atomic writer; boot-time recovery routine run by the first-boot service before anything else. Watchdog and journald settings in `deploy/`. Tests: state transitions as pure functions; Hyper-V power-cut test.
