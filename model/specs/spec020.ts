import type { Spec } from "../schema.ts";

/** Requirement ids of spec 020. The spec must have exactly these. */
export type Spec020Requirements =
  | "020-FR-001"
  | "020-FR-002"
  | "020-FR-003"
  | "020-FR-004"
  | "020-FR-005"
  | "020-FR-006"
  | "020-FR-007"
  | "020-FR-008"
  | "020-FR-009";

export const spec020: Spec<Spec020Requirements> = {
  number: "020",
  slug: "capture-everything",
  title: "Capture everything (owner, 2026-12-21)",
  ownersWords: [{ date: "2026-12-21", words: "Each server captures all diagnostics, forensics, compliance and other data through osquery, osquery ATC and OpenTelemetry, so reports can be prepared later." }],
  blocks: [
    { kind: "heading", text: "Design" },
    { kind: "paragraph", text: "**osquery pack** (`osquery-compliance.pack.json`, scheduled by osqueryd, results logged differentially to the filesystem logger and tailed by the collector):" },
    {
      kind: "bullets",
      items: [
        "Differential (added/removed events): `users`, `groups`, `user_groups`, `sudoers`, `authorized_keys`, `listening_ports`, `deb_packages`, `kernel_modules`, `startup_items`, `systemd_units`, `mounts`, `crontab`, `etc_hosts`, `interface_addresses`, `routes`.",
        "Snapshot (full state at a time): `os_version`, `system_info`, `patch_level` (package count plus the `update-result` sentence), `processes` (top 50 by memory), `logged_in_users`, `disk_encryption`, `mounts`, `smart_drive_info` where available.",
        "Schedule: hourly for access and network, daily for inventory, every 5 minutes for processes and logins, at start for everything.",
        "File integrity: `file_events` on `/etc/ssh`, `/etc/sudoers*`, `/etc/passwd`, `/etc/shadow`, `/etc/cron*`, `/opt/device-ops`, `/boot`; process events (auditd-backed `process_events`) opt-in through `FCR_FORENSICS_AUDIT=1`.",
      ],
    },
    { kind: "paragraph", text: "**ATC (auto table construction) tables** over device-ops's own SQLite files, read-only: `device_state` (phase, verdict, attempts), `device_flight` (temperature, load, throttle per second), `device_findings`, `device_emails` (what was sent, rejected, queued), `device_updates` (update sentence and time), `device_evidence` (chained compliance records), `device_heat_history` (governor level changes). So an agent or a report asks osquery SQL and gets answers with the same language for the OS and for device-ops." },
    { kind: "paragraph", text: "**OpenTelemetry pipeline**:" },
    {
      kind: "bullets",
      items: [
        "Resource attributes on everything: `service.name=device-ops`, `host.name` (chosen name), `device.ops.machine_id` (stable: machine-id of the installed system, survives renames), `host.id`, `os.type`, `os.version`, `device.model.identifier`, `device.ops.release`.",
        "Local durable files (`logs/metrics/traces.jsonl`) with retention in **days (90 logs, 365 evidence) and a size cap**; compliance and forensics evidence is never rotated out before its days end; a disk budget (at most 5 GB of 920 GB) is reported in `device-ops status`.",
        "Forward to the fleet collector (OTLP/HTTP, to OpenObserve) when it answers; file-backed send queue sized for 30 days of data, retry forever; the forward's last success time is a metric and a log line, and `evidence` reports it. TLS and a bearer header are configured when the collector offers them (`otlpForwardHeaders` in config, secrets from a root-only file, never in the repo).",
        "PostHog: a second exporter through PostHog's OTLP/HTTP logs endpoint with a project key from a root-only file; only compliance and triage verdict events are sent (not raw metrics).",
        "Prometheus endpoint binds to 127.0.0.1 unless configured otherwise.",
      ],
    },
    { kind: "heading", text: "Requirements" },
    { kind: "requirements" },
  ],
  requirements: {
    "020-FR-001": { text: "osquery runs the pack above on its schedule with differential logging for the access, network and package tables." },
    "020-FR-002": { text: "ATC tables expose `device_state`, `device_flight`, `device_findings`, `device_emails`, `device_updates`, `device_evidence` and `device_heat_history`." },
    "020-FR-003": { text: "file-integrity events cover the listed paths." },
    "020-FR-004": { text: "every signal carries `device.ops.machine_id` and `host.name`; a rename does not split history." },
    "020-FR-005": { text: "local retention is in days with a disk budget; evidence outlives raw telemetry." },
    "020-FR-006": { text: "forwarding reports its last success and keeps a durable queue for 30 days; a PostHog exporter sends verdict and compliance events." },
    "020-FR-007": { text: "the Prometheus port is loopback-only by default." },
    "020-FR-008": { text: "the install mail shows the watch-login command, not the default password; the default is shown on the machine's console only." },
    "020-FR-009": { text: "mail-retry noise on the install screen is one calm status line." },
  },
};
