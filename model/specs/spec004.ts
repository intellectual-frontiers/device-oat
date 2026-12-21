import type { Spec } from "../schema.ts";

/** Requirement ids of spec 004. The spec must have exactly these. */
export type Spec004Requirements =
  | "004-FR-001"
  | "004-FR-002"
  | "004-FR-003"
  | "004-FR-004"
  | "004-FR-005";

export const spec004: Spec<Spec004Requirements> = {
  number: "004",
  slug: "resilience",
  title: "Feature Specification: Resilience: crash evidence, watchdog, resume",
  ownersWords: [],
  blocks: [
    { kind: "paragraph", text: "**Feature Branch**: `004-resilience` | **Created**: 2026-12-20 | **Status**: Draft **Input**: \"Store the in-progress log so that if the machine dies we know where and why.\" The predecessor lost the evidence when a 4X4 BOX hard-froze after its tests." },
    { kind: "heading", text: "User Scenarios & Testing" },
    { kind: "heading", text: "User Story 1 - A freeze leaves evidence (P1)", level: 3 },
    { kind: "paragraph", text: "The run's records and a status snapshot are flushed to the device's disk at least every 10 s. After a freeze or power cut the next boot says where it stopped and shows the last temperatures and kernel messages." },
    { kind: "heading", text: "User Story 2 - A hung machine restarts itself (P1)", level: 3 },
    { kind: "paragraph", text: "A hardware watchdog restarts a machine that hangs. On the next boot the controller records a crash against the step that was running, emails it, and carries on from a safe point instead of repeating the step that froze." },
    { kind: "heading", text: "User Story 3 - Repeated crashes become a verdict (P2)", level: 3 },
    { kind: "paragraph", text: "After two unexpected restarts in one run, the verdict is \"unstable hardware: crashed during <step>\", with the evidence." },
    { kind: "heading", text: "Edge Cases", level: 3 },
    { kind: "paragraph", text: "Power cut with a read-only filesystem: journald and the telemetry store are on ext4 with `fsync` at the intervals above. A crash before the first email: shown on screen at the next boot." },
    { kind: "heading", text: "Requirements" },
    { kind: "requirements" },
    { kind: "heading", text: "Success Criteria" },
    {
      kind: "bullets",
      items: [
        "**SC-001**: In Hyper-V, cutting power mid-test leaves a state file naming the step, and the next boot's email names it.",
        "**SC-002**: A forced crash during a test results in a restart and a \"crashed during\" finding, not a loop.",
      ],
    },
  ],
  requirements: {
    "004-FR-001": { text: "Run state is a typed state machine persisted as JSON in `/var/device-oat/runs/<id>/state.json`, written atomically (write, fsync, rename) at every step change and every 10 s." },
    "004-FR-002": { text: "systemd `RuntimeWatchdogSec` is set, with the `iTCO_wdt` or `sp5100_tco` module loaded when present; if no watchdog exists the report says so." },
    "004-FR-003": { text: "Persistent journald and pstore are enabled so kernel panics survive." },
    "004-FR-004": { text: "A crash counter per run; a step that crashed once is retried at lower intensity (and flagged), a step that crashed twice is marked `crashed` and skipped." },
    "004-FR-005": { text: "The AMD idle workaround (`processor.max_cstate=1 idle=nomwait`, and `nvme_core.default_ps_max_latency_us=0`) is a documented option, recorded in the report when used." },
  },
};
