import type { Spec } from "../schema.ts";

export const spec008: Spec<never> = {
  number: "008",
  slug: "heat-governor",
  title: "Heat governor: test at \"good enough\" load instead of freezing",
  ownersWords: [],
  blocks: [
    { kind: "paragraph", text: "Owner (2026-12-20): scale the CPU load back instead of only pausing; some PCs cut power when too hot; default to good-enough loads; make it clear in `top` and the emails." },
    {
      kind: "bullets",
      items: [
        "Load levels 25/50/75/100 % of the time under load (SIGSTOP/SIGCONT duty cycle in a 4 s cycle). Start at 25 and ramp up 20 s per step while the CPU is 8 C under the comfort limit.",
        "Comfort limit = chip limit minus 15 C. Sustained 6 s above it, or a rise of 3 C per 2 s near it, eases off one level (10 s minimum between steps). Turbo/boost is switched off at 50 % or less and always restored (on exit and at the next boot).",
        "Pause (chip limit minus 10, sustained 10 s) and stop (minus 3, 30 s) remain as last resorts; after a pause the load restarts at 25 %.",
        "After an unplanned power loss during the burn the next run is capped one level below the level that was active (thermal.json `running: true` left behind).",
        "No temperature sensor: fixed 50 % load, said so in report, top and verdict; full load only with `device-oat test --load full`. The weekly check is capped at 75 %.",
        "Verdict: passed at full load / passed at reduced load (warn \"cooling is weak\" with the average and lowest level) / too hot even at the minimum (pause, stop: retest cooling). The email subject carries the load, e.g. `... (passed at 60% load, cooling weak)`; the body says what to check (dust, fan, heatsink, paste). First easing and any pause send their own email.",
        "`device-oat top`: yellow banner \"EASING OFF: CPU 84C, load 50%\", CPU panel shows load %, cap, turbo state, temperature and the easing limit; the load level is also an OpenTelemetry gauge (`load.level`).",
        "Test aid: `device-oat simtemp <C|off>` simulates a CPU temperature; any report using it says SIMULATED TEMPERATURE.",
        "Not yet: running memory and disk tests before the CPU burn (they still overlap), frequency capping beyond turbo off.",
      ],
    },
  ],
  requirements: {
  },
};
