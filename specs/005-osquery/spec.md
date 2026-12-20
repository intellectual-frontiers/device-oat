# Feature Specification: osquery inside device-oat

**Feature Branch**: `005-osquery` | **Created**: 2026-12-20 | **Status**: Draft
**Input**: "Fully integrate osquery into the USB stick and initial installation; when interrogating, testing, evaluating use osquery for whatever it supports and bespoke or existing libraries for the rest. Serve any device-oat reports on the machine through osquery ATCs in a creative, under-the-radar way. Combine osquery and OTEL in the most creatively contrarian but practical way." Owner approved the plan (2026-12-20, "proceed").

## User Scenarios & Testing
### US1 - Inventory comes from osquery (P1)
`interrogate` and `test` read system, CPU, memory modules, block devices, mounts, PCI/USB, network, kernel modules, packages, services and users from osquery; smartctl, memtester, fio, stress-ng, rasdaemon and sensors stay bespoke. If osquery is missing or fails, the previous collectors answer and the report says so.
**Independent test**: on a machine with osquery, both paths produce the same machine id, disk list and RAM size; with osquery removed, the run still completes.
### US2 - Reports are tables (P1)
Every run writes a ledger `/var/device-oat/ledger.db` (SQLite, WAL). osquery ATC exposes `oat_runs`, `oat_findings`, `oat_components`, `oat_emails`, `oat_flight`. `device-oat sql "<query>"` works over SSH. The mail key never enters the ledger.
### US3 - Vanishing hardware is a failure (P1)
Components are snapshotted before, during and after the burn-in; a component present before and absent later is a `fail` finding even if every stress tool passed.
### US4 - Drift (P2)
`device-oat drift` compares the accepted component list with the machine now.
### US5 - Flight recorder and verdict as queries (P2)
Every 10 s one row (step, load, heat, memory, device-event counts) goes into a ring table (fsynced); after a freeze one query shows the last minute. Verdict rules are SQL that returns rows only when something is wrong; the report quotes the rows; each finding carries its trace id.

## Requirements
- **FR-001**: osquery from the official package, pinned by version and sha256 in `image/build.sh`, installed in the live image and the installed system. Local only: no fleet enrolment, no listening port, no extensions.
- **FR-002**: `osqueryd` runs with a flags file and a memory limit so it cannot compete with the memory test.
- **FR-003**: osquery output is decoded into typed values (decoders, no casts). A decoder failure is an inventory finding, never a crash.
- **FR-004**: Ledger schema versioned (`PRAGMA user_version`); writes are transactional; readable by group adm; no secrets.
- **FR-005**: ATC config in `/etc/osquery/osquery.conf` lists the five tables with typed columns; `osqueryi` can query them without root-only files except where documented.
- **FR-006**: osquery's results log is ingested by the collector (filelog) so differential results appear in OTEL; trace ids link findings to spans.
- **FR-007**: The image build fails if the package hash does not match.

## Out of scope
Fleet management, osquery extensions, remote TLS config, FIM.
