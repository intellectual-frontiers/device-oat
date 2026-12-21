# 015 Continuous compliance (compliance as code over OpenTelemetry)

Owner direction (2026-12-21): device-oat is the triage, auditing and continuous-compliance infrastructure for any Linux device. Debian 13 first, other distributions later.

## Assumption to confirm
The owner wrote "NIST 800-52". This spec assumes **NIST SP 800-53 Rev. 5** (security and privacy controls; the family OSCAL models) together with **ISO/IEC 27001:2022 Annex A**. SP 800-52 (TLS guidelines) is covered as one evidence item (TLS settings of the mail relay and OTLP), not as the catalogue.

## Shape
1. **Base**: Debian 13 slim, latest updates at install, sshd. (Existing.)
2. **Collectors**: OpenTelemetry collector plus osquery are the only local collectors. Forensic items (spec 014: heartbeat, boot ledger, journal, osquery snapshots) and every other signal are OTel logs/metrics/traces; the fleet collector is optional (forwarded when it answers, local durable files always).
3. **Controls as code**: each control check is a typed TypeScript value (`src/compliance/controls.ts`): id, framework mappings (800-53 control ids, ISO 27001 Annex A ids), an osquery SQL or a typed probe, a pass rule, and remediation text. Rules run read-only on a schedule (weekly cron, plus at the end of every triage) and on demand: `device-oat comply [--json]`.
4. **Evidence is telemetry**: every check result is an OTel log record (`event=compliance.check`, attributes `control.id`, `framework`, `result`, `evidence`, `run.id`, host and boot id) stored in the same durable files as everything else and forwarded the same way. No separate evidence database: the OTel stream IS the evidence trail (append-only, hash-chained per day: each daily record carries the previous digest, so tampering with history is visible).
5. **OSCAL**: `device-oat oscal` renders from the stored stream, never from live state: an OSCAL *assessment-results* document (findings, observations, reviewed-controls) per run, and a component-definition for the device-oat image (which controls it implements). Profile = a small FCR baseline selecting 800-53 and 27001 controls that a single Linux host can evidence.
6. **Unconventional, practical parts**: (a) results double as the triage verdict inputs, so a device that fails baseline compliance gets REUSE WITH CAUTION or RETIRE reasons in plain words; (b) drift is a metric: `compliance.controls.failing` gauge per framework, visible in `device-oat top` and the weekly mail; (c) the hash chain is anchored in each mail footer, so the mailbox is an external witness; (d) auditd (spec 014 F10) is opt-in evidence for CC6/CC7-style controls.

## Stages
- S1: control type model + 25 host-level checks (ssh hardening, updates current, firewall, users/sudo, time sync, disk encryption state, journald persistence, auditd presence, TLS for mail/OTLP, accounts with empty passwords) with 800-53/27001 mapping; `device-oat comply`; OTel emit; tests.
- S2: OSCAL assessment-results + component-definition export, hash chain, weekly mail section.
- S3: verdict integration, `top` panel, Hyper-V acceptance (`acceptance-vm`) checks, README.
- S4: other distributions (package-manager abstraction), fleet-wide OSCAL profile shared with the fleet repo.

The forensics thread's OSCAL / evidence-map work in the fleet repo is the source for the profile and control ids; reconcile there before S2.

## Requirements
- FR-001: control checks are typed data (probe, rule, NIST 800-53 and ISO 27001 ids, remediation) and `device-oat comply` runs them read-only.
- FR-002: every result is an OpenTelemetry log record in a hash chain; a broken chain is detected by `device-oat evidence`.
- FR-003: `device-oat oscal` renders OSCAL assessment-results from the stored records (stage S2, not built).
