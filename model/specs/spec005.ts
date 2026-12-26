import type { Spec } from "../schema.ts";

/** Requirement ids of spec 005. The spec must have exactly these. */
export type Spec005Requirements =
  | "005-FR-001"
  | "005-FR-002"
  | "005-FR-003"
  | "005-FR-004"
  | "005-FR-005"
  | "005-FR-006"
  | "005-FR-007";

export const spec005: Spec<Spec005Requirements> = {
  number: "005",
  slug: "osquery",
  title: "Feature Specification: osquery inside device-ops",
  ownersWords: [],
  blocks: [
    { kind: "paragraph", text: "**Feature Branch**: `005-osquery` | **Created**: 2026-12-20 | **Status**: Draft **Input**: \"Fully integrate osquery into the USB stick and initial installation; when interrogating, testing, evaluating use osquery for whatever it supports and bespoke or existing libraries for the rest. Serve any device-ops reports on the machine through osquery ATCs in a creative, under-the-radar way. Combine osquery and OTEL in the most creatively contrarian but practical way.\" Owner approved the plan (2026-12-20, \"proceed\")." },
    { kind: "heading", text: "User Scenarios & Testing" },
    { kind: "heading", text: "US1 - Inventory comes from osquery (P1)", level: 3 },
    { kind: "paragraph", text: "`interrogate` and `test` read system, CPU, memory modules, block devices, mounts, PCI/USB, network, kernel modules, packages, services and users from osquery; smartctl, memtester, fio, stress-ng, rasdaemon and sensors stay bespoke. If osquery is missing or fails, the previous collectors answer and the report says so. **Independent test**: on a machine with osquery, both paths produce the same machine id, disk list and RAM size; with osquery removed, the run still completes." },
    { kind: "heading", text: "US2 - Reports are tables (P1)", level: 3 },
    { kind: "paragraph", text: "Every run writes a ledger `/var/device-ops/ledger.db` (SQLite, WAL). osquery ATC exposes `device_runs`, `device_findings`, `device_components`, `device_emails`, `device_flight`. `device-ops sql \"<query>\"` works over SSH. The mail key never enters the ledger." },
    { kind: "heading", text: "US3 - Vanishing hardware is a failure (P1)", level: 3 },
    { kind: "paragraph", text: "Components are snapshotted before, during and after the burn-in; a component present before and absent later is a `fail` finding even if every stress tool passed." },
    { kind: "heading", text: "US4 - Drift (P2)", level: 3 },
    { kind: "paragraph", text: "`device-ops drift` compares the accepted component list with the machine now." },
    { kind: "heading", text: "US5 - Flight recorder and verdict as queries (P2)", level: 3 },
    { kind: "paragraph", text: "Every 10 s one row (step, load, heat, memory, device-event counts) goes into a ring table (fsynced); after a freeze one query shows the last minute. Verdict rules are SQL that returns rows only when something is wrong; the report quotes the rows; each finding carries its trace id." },
    { kind: "heading", text: "Requirements" },
    { kind: "requirements" },
    { kind: "heading", text: "Out of scope" },
    { kind: "paragraph", text: "Fleet management, osquery extensions, remote TLS config, FIM." },
  ],
  requirements: {
    "005-FR-001": { text: "osquery from the official package, pinned by version and sha256 in `image/build.sh`, installed in the live image and the installed system. Local only: no fleet enrolment, no listening port, no extensions." },
    "005-FR-002": { text: "`osqueryd` runs with a flags file and a memory limit so it cannot compete with the memory test." },
    "005-FR-003": { text: "osquery output is decoded into typed values (decoders, no casts). A decoder failure is an inventory finding, never a crash." },
    "005-FR-004": { text: "Ledger schema versioned (`PRAGMA user_version`); writes are transactional; readable by group adm; no secrets." },
    "005-FR-005": { text: "ATC config in `/etc/osquery/osquery.conf` lists the five tables with typed columns; `osqueryi` can query them without root-only files except where documented." },
    "005-FR-006": { text: "osquery's results log is ingested by the collector (filelog) so differential results appear in OTEL; trace ids link findings to spans." },
    "005-FR-007": { text: "The image build fails if the package hash does not match." },
  },
};
