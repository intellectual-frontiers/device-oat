/**
 * How long the ledger keeps evidence (spec 032 FR-009). Nothing a dated report may cite is dropped: every row of the last `fullDays` days stays; older rows are thinned to the first of each day and each control or query, never to nothing. The policy is typed data and every compaction is written to `device_meta`.
 *
 * @module
 */
export interface EvidencePolicy { readonly fullDays: number }
export const EVIDENCE_POLICY: EvidencePolicy = { fullDays: 400 };

/** The part of a SQLite database that compaction uses (bun:sqlite's Database has it). */
export interface RetentionDb { query(sql: string): { run(...bindings: (string | number)[]): { readonly changes: number | bigint } }; transaction(body: () => void): () => void }

/** Thins the evidence tables and records what it did. Returns the number of rows removed. Running it twice removes nothing more. */
// @satisfies 032-FR-009
export const compactEvidence = (db: RetentionDb, now: Date = new Date(), policy: EvidencePolicy = EVIDENCE_POLICY): number => {
  const cutoff = new Date(now.getTime() - policy.fullDays * 86_400_000).toISOString();
  let removed = 0;
  const thin = (table: string, key: string): void => {
    removed += Number(db.query(`DELETE FROM ${table} WHERE at < ? AND rowid NOT IN (SELECT MIN(rowid) FROM ${table} WHERE at < ? GROUP BY ${key}, substr(at, 1, 10))`).run(cutoff, cutoff).changes);
  };
  db.transaction(() => {
    thin("device_controls", "control_id"); thin("device_snapshots", "query_name"); thin("device_snapshots_restricted", "query_name");
    const at = now.toISOString(), put = db.query("INSERT OR REPLACE INTO device_meta (key, value, at) VALUES (?, ?, ?)");
    put.run("evidence_compacted_at", at, at); put.run("evidence_compacted_rows", String(removed), at); put.run("evidence_full_days", String(policy.fullDays), at);
  })();
  return removed;
};
