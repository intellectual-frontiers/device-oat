# Plan: osquery inside device-oat
1. `src/osq/query.ts`: typed runner (`osqueryi --json`), decoders per table, fallback to existing collectors.
2. `src/ledger/ledger.ts`: bun:sqlite ledger, schema v1, insert/read functions, flight ring (keeps last 6 h).
3. `deploy/osquery/osquery.conf` (ATC + schedule) and `osquery.flags`; units for osqueryd; collector `filelog` for `/var/log/osquery/osqueryd.results.log`.
4. `src/commands/sql.ts`, `drift.ts`; test.ts writes ledger rows, snapshots components three times.
5. Verdict rules as SQL in `src/evaluate/rules.ts` (pure list of named queries) run against the ledger.
6. Image: package pin, install in chroot hook, enable service in installed system only.
7. README: sql/drift usage; Hyper-V verification per README.
