import type { Spec } from "../schema.ts";

/** Requirement ids of spec 002. The spec must have exactly these. */
export type Spec002Requirements =
  | "002-FR-001"
  | "002-FR-002"
  | "002-FR-003"
  | "002-FR-004"
  | "002-FR-005"
  | "002-FR-006"
  | "002-FR-007"
  | "002-FR-008";

export const spec002: Spec<Spec002Requirements> = {
  number: "002",
  slug: "telemetry",
  title: "Feature Specification: Telemetry with OpenTelemetry",
  ownersWords: [],
  blocks: [
    { kind: "paragraph", text: "**Feature Branch**: `002-telemetry` | **Created**: 2026-12-20 | **Status**: Draft **Input**: \"Use OpenTelemetry to store logs, metrics, traces and do all triaging using OpenTelemetry. Install a local collector which allows me to check in on the triaging remotely.\"" },
    { kind: "heading", text: "User Scenarios & Testing" },
    { kind: "heading", text: "User Story 1 - Everything a run does is recorded (P1)", level: 3 },
    { kind: "paragraph", text: "Each run is a trace; each step, test and disk is a span; temperatures, progress and rates are metrics; messages are logs. Records are stored durably on the device. **Independent Test**: run `interrogate` with the collector stopped: records land in the spool file; start the collector: nothing is lost and the records arrive in its store." },
    { kind: "heading", text: "User Story 2 - Check in remotely (P1)", level: 3 },
    { kind: "paragraph", text: "Over SSH, `device-ops oat status`, `logs -f` and `report` show a run in progress; a Prometheus-format metrics page is available on the LAN; optionally the collector forwards everything to an OTLP endpoint given in the configuration." },
    { kind: "heading", text: "User Story 3 - Evidence survives a crash (P2)", level: 3 },
    { kind: "paragraph", text: "After a freeze or power cut the records up to the last few seconds are on disk and are shown by the next boot." },
    { kind: "heading", text: "Edge Cases", level: 3 },
    { kind: "paragraph", text: "Collector down: spool. Disk full: telemetry is dropped before the run is harmed. Forward target unreachable: the persistent queue holds the data." },
    { kind: "heading", text: "Requirements" },
    { kind: "requirements" },
    { kind: "heading", text: "Success Criteria" },
    {
      kind: "bullets",
      items: [
        "**SC-001**: With the collector stopped for a whole run, no record is lost and all are delivered after it starts.",
        "**SC-002**: A run's trace shows every step with its start, end, result and disk.",
        "**SC-003**: After a hard power cut, the telemetry store holds records up to within 10 s of the cut.",
      ],
    },
    { kind: "heading", text: "Assumptions" },
    { kind: "paragraph", text: "The collector binary is baked into the installer image (no download at install time). Viewing history from many machines needs a backend of the operator's choice; the controller does not ship one." },
  ],
  requirements: {
    "002-FR-001": { text: "A local OpenTelemetry Collector (contrib build) runs as a systemd service from first boot, bound to 127.0.0.1:4317/4318." },
    "002-FR-002": { text: "The collector receives OTLP, host metrics, journald and kernel logs, and writes them to `/var/device-oat/otel/` as rotated JSONL with a persistent sending queue." },
    "002-FR-003": { text: "The controller emits OTLP/HTTP JSON itself (no SDK dependency); when the collector is unreachable it appends to `/var/device-oat/otel/spool.jsonl`." },
    "002-FR-004": { text: "Resource attributes: `service.name=device-oat`, `host.name`, `device.oat.machine_id`, `device.oat.run_id`." },
    "002-FR-005": { text: "The Prometheus exporter listens on port 9464, restricted by the firewall to private ranges." },
    "002-FR-006": { text: "An optional `otlp.forward` setting in `/etc/device-oat/device-oat.json` adds an OTLP exporter to a remote endpoint." },
    "002-FR-007": { text: "Verdicts are computed from recorded evidence (the same typed `Evidence` stored with the run)." },
    "002-FR-008": { text: "No secret ever appears in a log, span or metric attribute." },
  },
};
