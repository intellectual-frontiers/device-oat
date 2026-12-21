# 020 Capture everything (owner, 2026-12-21)

Owner: each server captures all diagnostics, forensics, compliance and other data through osquery, osquery ATC and OpenTelemetry, so reports can be prepared later.

## Design

**osquery pack** (`osquery-compliance.pack.json`, scheduled by osqueryd, results logged differentially to the filesystem logger and tailed by the collector):
- Differential (added/removed events): `users`, `groups`, `user_groups`, `sudoers`, `authorized_keys`, `listening_ports`, `deb_packages`, `kernel_modules`, `startup_items`, `systemd_units`, `mounts`, `crontab`, `etc_hosts`, `interface_addresses`, `routes`.
- Snapshot (full state at a time): `os_version`, `system_info`, `patch_level` (package count plus the `update-result` sentence), `processes` (top 50 by memory), `logged_in_users`, `disk_encryption`, `mounts`, `smart_drive_info` where available.
- Schedule: hourly for access and network, daily for inventory, every 5 minutes for processes and logins, at start for everything.
- File integrity: `file_events` on `/etc/ssh`, `/etc/sudoers*`, `/etc/passwd`, `/etc/shadow`, `/etc/cron*`, `/opt/device-oat`, `/boot`; process events (auditd-backed `process_events`) opt-in through `FCR_FORENSICS_AUDIT=1`.

**ATC (auto table construction) tables** over device-oat's own SQLite files, read-only: `oat_state` (phase, verdict, attempts), `oat_flight` (temperature, load, throttle per second), `oat_findings`, `oat_emails` (what was sent, rejected, queued), `oat_updates` (update sentence and time), `oat_evidence` (chained compliance records), `oat_heat_history` (governor level changes). So an agent or a report asks osquery SQL and gets answers with the same language for the OS and for device-oat.

**OpenTelemetry pipeline**:
- Resource attributes on everything: `service.name=device-oat`, `host.name` (chosen name), `device.oat.machine_id` (stable: machine-id of the installed system, survives renames), `host.id`, `os.type`, `os.version`, `device.model.identifier`, `device.oat.release`.
- Local durable files (`logs/metrics/traces.jsonl`) with retention in **days (90 logs, 365 evidence) and a size cap**; compliance and forensics evidence is never rotated out before its days end; a disk budget (at most 5 GB of 920 GB) is reported in `device-oat status`.
- Forward to the fleet collector (OTLP/HTTP, to OpenObserve) when it answers; file-backed send queue sized for 30 days of data, retry forever; the forward's last success time is a metric and a log line, and `evidence` reports it. TLS and a bearer header are configured when the collector offers them (`otlpForwardHeaders` in config, secrets from a root-only file, never in the repo).
- PostHog: a second exporter through PostHog's OTLP/HTTP logs endpoint with a project key from a root-only file; only compliance and triage verdict events are sent (not raw metrics).
- Prometheus endpoint binds to 127.0.0.1 unless configured otherwise.

## Requirements
- FR-001: osquery runs the pack above on its schedule with differential logging for the access, network and package tables.
- FR-002: ATC tables expose `oat_state`, `oat_flight`, `oat_findings`, `oat_emails`, `oat_updates`, `oat_evidence` and `oat_heat_history`.
- FR-003: file-integrity events cover the listed paths.
- FR-004: every signal carries `device.oat.machine_id` and `host.name`; a rename does not split history.
- FR-005: local retention is in days with a disk budget; evidence outlives raw telemetry.
- FR-006: forwarding reports its last success and keeps a durable queue for 30 days; a PostHog exporter sends verdict and compliance events.
- FR-007: the Prometheus port is loopback-only by default.
- FR-008: the install mail shows the watch-login command, not the default password; the default is shown on the machine's console only.
- FR-009: mail-retry noise on the install screen is one calm status line.
