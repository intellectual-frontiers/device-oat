import type { Spec } from "../schema.ts";

/** Requirement ids of spec 032. The spec must have exactly these. 001 to 006, 009 and 010 are built (010 in part); the others are open and listed in the unbound baseline. */
export type Spec032Requirements =
  | "032-FR-001"
  | "032-FR-002"
  | "032-FR-003"
  | "032-FR-004"
  | "032-FR-005"
  | "032-FR-006"
  | "032-FR-007"
  | "032-FR-008"
  | "032-FR-009"
  | "032-FR-010"
  | "032-FR-011"
  | "032-FR-012"
  | "032-FR-013"
  | "032-FR-014";

export const spec032: Spec<Spec032Requirements> = {
  number: "032",
  slug: "estate-readiness",
  title: "What the estate and the operators need from device-ops and device-query",
  ownersWords: [
    { date: "2026-12-24", words: "Do an adversarial review of device-ops and device-query to see what else should be put into those libraries to make it easier for the estate queries and fleet operators to do their jobs. Be sure everything is strongly typed and in ontology, specs and code not your working memory." },
  ],
  blocks: [
    { kind: "paragraph", text: "An adversarial review (2026-12-24) of what a gatherer of many devices (agora lib/estate-query) and a fleet operator still have to guess, recompute or read from text. Each finding is a requirement: those marked built are in this repository with tests, the open ones are named so they are not lost in a thread." },
    { kind: "paragraph", text: "Findings in short: the ledger had no catalog, no current-state view, no way to tell missing evidence from good evidence and no facts about itself; a certificate remake changed the fingerprint with no trace; the mail's database record and the db-access login were untyped text; controls probe less than they claim; a reader password and a certificate cannot be rotated by a verb; nothing is pushed when evidence changes; and the estate library does not yet check a contract version." },
    { kind: "requirements" },
  ],
  requirements: {
    "032-FR-001": { text: "The ledger states what it offers: `src/ledger/contract.ts` lists every relation (table or view) with its grain, purpose, audience (reader or elevated) and typed columns, and carries `LEDGER_CONTRACT_VERSION`, raised only when a column goes or changes meaning. A test holds the ledger's DDL, this catalog and the osquery ATC fragment (`src/install/osquery-atc.json`, generated from it) in step, so a reader never meets a relation the catalog does not name. `oat_emails` is written by the outbox (a mail sent or refused, never as root), so what the machine mailed can be asked. Views `oat_controls_latest` (newest result of each control), `oat_failing` (newest result not pass) and `oat_coverage` (expected evidence with the time and result of the newest) answer in one SELECT what the estate otherwise rebuilds with window functions." },
    "032-FR-002": { text: "The ledger knows what evidence it should hold and about itself: `oat_expected` lists every baseline control and every pack query that has SOC 2 criteria, and `oat_meta` holds the contract version, the device-ops version, the machine id, the certificate fingerprint and end date, the fingerprint it replaced and when, and when evidence was last ingested. Both are rewritten whenever evidence is ingested, so evidence that is missing is told from evidence that is fine." },
    "032-FR-003": { text: "A certificate rotation is never silent: when `ensure` makes a new device-query certificate it records the fingerprint it replaced and the time in `tls/rotation.json` (fingerprints only), and every reader of the certificate (`oat_meta`, the fleet mail, `root db-access`) gets the typed `TlsInfo` (fingerprint, end date, previous fingerprint, rotated at). A rotation record counts only for the certificate it names." },
    "032-FR-004": { text: "A fleet mail's `data.deviceQuery` is a typed record, `DeviceQueryAnnouncement` (src/install/dbaccess.ts): where the database is, which certificate to pin and until when, the fingerprint it replaced, the ledger contract version, the names of the relations the reader may ask for and, apart, those only the elevated role may read. It holds no secret, has a builder, a parser that names the field that is wrong, and a JSON Schema that is part of schema/fleet-message.schema.json." },
    "032-FR-005": { text: "`device-ops root db-access` prints one typed record, `DbAccess`, with a record version, the reader login, the ledger contract version, the typed certificate facts and the certificate, and refuses with a named reason when the login is missing; `parseDbAccess` reads it back. It is the only verb that shows a secret and its use is mailed." },
    "032-FR-006": { text: "Rotating the reader password is a verb: `device-ops root rotate-reader` makes a new password, restarts device-query, mails a typed audit notice (no password) and prints the new `DbAccess`, so a gatherer refreshes its 0600 password file without reinstalling. The fleet login may run it." },
    "032-FR-007": { text: "A device warns before its certificate ends and can be given a new one with an overlap: a control `tls-certificate-valid` (30 days left), a verb `root rotate-cert` that keeps the old certificate accepted until the gatherer has pinned the new fingerprint, and a typed mail `device.certificate.rotated` carrying the `TlsInfo`." },
    "032-FR-008": { text: "Evidence is pushed as well as polled: each comply run sends one typed mail, nature type `device.compliance.report`, whose data holds the run id, the counts of pass, fail and unknown, the ids of the failing controls and the contract version, so the fleet inbox is a queue of evidence and a gatherer need not mount a device to learn it is failing." },
    "032-FR-009": { text: "Evidence is kept by a stated policy and never deleted silently: the oat_controls, oat_snapshots and oat_snapshots_restricted tables are compacted (full rows for 400 days, then one row a day), the policy is typed data, and a prune is recorded in `oat_meta`. SOC 2 Type 1 needs the state at a date, so nothing that a dated report may cite is removed. OPEN." },
    "032-FR-010": { text: "`root status` prints a typed `DeviceStatus` with a record version: device-ops version, ledger contract version, time of the last comply run and the last acceptance run with their results, certificate end date, state of the units and the mail queue, and the pending upgrade, so an upgrade and a health check need no text. Built so far: the `estate` block of `status --json` (version, contract version, evidence and last control time, failing and unknown counts, certificate end) with a parser; the units, the last acceptance run and the pending upgrade are still read from the old fields. OPEN." },
    "032-FR-011": { text: "First contact needs no mail: `device-ops enroll --json` prints a typed `Enrollment` (the announcement of requirement 004, the SSH host key fingerprint, the machine id, the ledger contract version) and no secret, so a person or an agent can approve a device for the estate before any mail was sent. OPEN." },
    "032-FR-012": { text: "The controls say what they probe and probe what they say: `firewall-active` passes for nftables, firewalld, ufw or a non-empty ruleset (it probes only the nftables unit, so another firewall fails it wrongly), `ssh-forwarding-limited` probes agent forwarding as well as X11 (its title claims both; it reads X11 only), and `auditd-present` also asks that the service runs. A control has one or more probes. OPEN." },
    "032-FR-013": { text: "A ledger of a newer device-ops is opened by an older one without failing: new relations are additive (`IF NOT EXISTS`), `PRAGMA user_version` is raised only for a change that breaks a reader, and a test opens a ledger written by the next version with the previous code. Today an older device-ops throws on a higher schema version after a rollback. OPEN." },
    "032-FR-014": { text: "For the estate library (agora lib/estate-query and lib/device-query, not this repository): mount only a device whose announced `ledgerContractVersion` it knows; use `oat_failing`, `oat_coverage` and `oat_meta` instead of recomputing them; pin the new fingerprint only when the previous one is the pinned one (a rotation) and treat any other change as a candidate that a person approves; read `oat_meta.evidence_ingested_at` for staleness; keep an owner-written list of accepted risks (a waiver names a control, a device, a reason and an end date) in the identity data and show it beside `oat_failing`. OPEN." },
  },
};
