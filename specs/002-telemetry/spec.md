# Feature Specification: Telemetry with OpenTelemetry

**Feature Branch**: `002-telemetry` | **Created**: 2026-12-20 | **Status**: Draft
**Input**: "Use OpenTelemetry to store logs, metrics, traces and do all triaging using OpenTelemetry. Install a local collector which allows me to check in on the triaging remotely."

## User Scenarios & Testing
### User Story 1 - Everything a run does is recorded (P1)
Each run is a trace; each step, test and disk is a span; temperatures, progress and rates are metrics; messages are logs. Records are stored durably on the device.
**Independent Test**: run `interrogate` with the collector stopped: records land in the spool file; start the collector: nothing is lost and the records arrive in its store.
### User Story 2 - Check in remotely (P1)
Over SSH, `device-oat status`, `logs -f` and `report` show a run in progress; a Prometheus-format metrics page is available on the LAN; optionally the collector forwards everything to an OTLP endpoint given in the configuration.
### User Story 3 - Evidence survives a crash (P2)
After a freeze or power cut the records up to the last few seconds are on disk and are shown by the next boot.

### Edge Cases
Collector down: spool. Disk full: telemetry is dropped before the run is harmed. Forward target unreachable: the persistent queue holds the data.

## Requirements
- **FR-001**: A local OpenTelemetry Collector (contrib build) runs as a systemd service from first boot, bound to 127.0.0.1:4317/4318.
- **FR-002**: The collector receives OTLP, host metrics, journald and kernel logs, and writes them to `/var/device-oat/otel/` as rotated JSONL with a persistent sending queue.
- **FR-003**: The controller emits OTLP/HTTP JSON itself (no SDK dependency); when the collector is unreachable it appends to `/var/device-oat/otel/spool.jsonl`.
- **FR-004**: Resource attributes: `service.name=device-oat`, `host.name`, `device.oat.machine_id`, `device.oat.run_id`.
- **FR-005**: The Prometheus exporter listens on port 9464, restricted by the firewall to private ranges.
- **FR-006**: An optional `otlp.forward` setting in `/etc/device-oat/device-oat.json` adds an OTLP exporter to a remote endpoint.
- **FR-007**: Verdicts are computed from recorded evidence (the same typed `Evidence` stored with the run).
- **FR-008**: No secret ever appears in a log, span or metric attribute.

## Success Criteria
- **SC-001**: With the collector stopped for a whole run, no record is lost and all are delivered after it starts.
- **SC-002**: A run's trace shows every step with its start, end, result and disk.
- **SC-003**: After a hard power cut, the telemetry store holds records up to within 10 s of the cut.
## Assumptions
The collector binary is baked into the installer image (no download at install time). Viewing history from many machines needs a backend of the operator's choice; the controller does not ship one.
