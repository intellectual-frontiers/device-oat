/** The ledger: one SQLite file that holds the machine's medical record. osquery's ATC reads it as tables (device_*, op_*); device-ops reads it too.
 *  Never holds secrets. WAL mode so osquery can read while a run writes. */
import { Database } from "bun:sqlite";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** The BREAKING generation of the ledger file (`PRAGMA user_version`). It is raised only for a change that would make an older reader wrong (a column removed or changed in meaning); every other change is additive (`IF NOT EXISTS`, a new relation or column) and leaves it alone, so a ledger written by a newer device-ops is still opened by an older one after a rollback (spec 032 FR-013). */
export const SCHEMA_VERSION = 1;

export type Severity = "fail" | "warn";
export interface FlightRow { readonly at: string; readonly runId: string; readonly step: string; readonly load1: number; readonly cpuC: number | null; readonly memFreeMiB: number; readonly devices: number }
export interface FindingRow { readonly runId: string; readonly severity: Severity; readonly code: string; readonly subject: string; readonly message: string; readonly traceId: string }
export interface ComponentRow { readonly runId: string; readonly phase: "before" | "during" | "after" | "accepted"; readonly kind: string; readonly id: string; readonly detail: string }

export interface ReadinessRow { readonly component: string; readonly state: string; readonly since: string; readonly observedAt: string; readonly trend: string; readonly signalsJson: string; readonly evidence: string }

export type Ledger = {
  readonly db: Database;
  startRun(runId: string, depth: string, machineId: string): void;
  finishRun(runId: string, verdict: string): void;
  addFinding(f: FindingRow): void;
  addComponents(rows: readonly ComponentRow[]): void;
  addEmail(subject: string, status: "queued" | "sent" | "rejected"): void;
  flight(row: FlightRow, keepRows?: number): void;
  /** Replaces the rows of `op_readiness` (spec 033 FR-008): one per component and `device` for the whole. */
  setReadiness(rows: readonly ReadinessRow[]): void;
  close(): void;
};

const DDL = `
CREATE TABLE IF NOT EXISTS device_runs (run_id TEXT PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT, depth TEXT NOT NULL, machine_id TEXT NOT NULL, verdict TEXT);
CREATE TABLE IF NOT EXISTS device_findings (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, severity TEXT NOT NULL CHECK (severity IN ('fail','warn')), code TEXT NOT NULL, subject TEXT NOT NULL, message TEXT NOT NULL, trace_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS device_components (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, phase TEXT NOT NULL CHECK (phase IN ('before','during','after','accepted')), kind TEXT NOT NULL, component_id TEXT NOT NULL, detail TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS device_controls (run_id TEXT NOT NULL, at TEXT NOT NULL, control_id TEXT NOT NULL, title TEXT NOT NULL, result TEXT NOT NULL, evidence TEXT NOT NULL, nist80053 TEXT NOT NULL, iso27001 TEXT NOT NULL, soc2 TEXT NOT NULL, remediation TEXT NOT NULL, PRIMARY KEY (run_id, control_id));
CREATE TABLE IF NOT EXISTS device_snapshots (run_id TEXT NOT NULL, at TEXT NOT NULL, query_name TEXT NOT NULL, soc2 TEXT NOT NULL, row_count INTEGER NOT NULL, rows_json TEXT NOT NULL, PRIMARY KEY (run_id, query_name));
CREATE TABLE IF NOT EXISTS device_snapshots_restricted (run_id TEXT NOT NULL, at TEXT NOT NULL, query_name TEXT NOT NULL, soc2 TEXT NOT NULL, row_count INTEGER NOT NULL, rows_json TEXT NOT NULL, PRIMARY KEY (run_id, query_name));
CREATE TABLE IF NOT EXISTS device_emails (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, subject TEXT NOT NULL, status TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS device_flight (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, run_id TEXT NOT NULL, step TEXT NOT NULL, load1 REAL NOT NULL, cpu_c REAL, mem_free_mib INTEGER NOT NULL, devices INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS device_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS device_views (name TEXT NOT NULL, version INTEGER NOT NULL, sha256 TEXT NOT NULL, purpose TEXT NOT NULL, columns_json TEXT NOT NULL, sql TEXT NOT NULL, PRIMARY KEY (name, version));
CREATE TABLE IF NOT EXISTS device_expected (kind TEXT NOT NULL CHECK (kind IN ('control','snapshot')), name TEXT NOT NULL, soc2 TEXT NOT NULL, PRIMARY KEY (kind, name));
CREATE VIEW IF NOT EXISTS device_controls_latest AS SELECT c.run_id, c.at, c.control_id, c.title, c.result, c.evidence, c.nist80053, c.iso27001, c.soc2, c.remediation FROM device_controls c WHERE c.rowid = (SELECT x.rowid FROM device_controls x WHERE x.control_id = c.control_id ORDER BY x.at DESC, x.rowid DESC LIMIT 1);
CREATE TABLE IF NOT EXISTS op_readiness (component TEXT PRIMARY KEY, state TEXT NOT NULL, since TEXT NOT NULL, observed_at TEXT NOT NULL, trend TEXT NOT NULL, signals_json TEXT NOT NULL, evidence TEXT NOT NULL);
CREATE VIEW IF NOT EXISTS op_readiness_attention AS SELECT component, state, since, observed_at, trend, signals_json, evidence FROM op_readiness WHERE state NOT IN ('ready','unknown');
CREATE VIEW IF NOT EXISTS device_failing AS SELECT run_id, at, control_id, title, result, evidence, nist80053, iso27001, soc2, remediation FROM device_controls_latest WHERE result <> 'pass';
DROP VIEW IF EXISTS device_coverage;
CREATE VIEW device_coverage AS SELECT e.kind AS kind, e.name AS name, e.soc2 AS soc2, l.at AS last_at, l.result AS last_result, COALESCE(l.n, 0) AS rows FROM device_expected e LEFT JOIN (SELECT 'control' AS kind, control_id AS name, at, result, CAST(NULL AS INTEGER) AS n FROM device_controls_latest UNION ALL SELECT 'snapshot', query_name, MAX(at), 'collected', row_count FROM device_snapshots GROUP BY query_name UNION ALL SELECT 'snapshot', query_name, MAX(at), 'collected', row_count FROM device_snapshots_restricted GROUP BY query_name) l ON l.kind = e.kind AND l.name = e.name;
`;

// @satisfies 032-FR-013
export const openLedger = (path: string): Ledger => {
  mkdirSync(dirname(path), { recursive: true });
  const fresh = !existsSync(path);
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
  const v = (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
  // A newer generation (a breaking change) is refused; anything else, including a ledger a newer device-ops added relations to, is opened as it is: the DDL is additive and never lowers the number.
  if (v > SCHEMA_VERSION) throw new Error(`ledger generation ${v} is newer than this device-ops (${SCHEMA_VERSION}) and was written by a breaking change`);
  db.exec(DDL); if (v < SCHEMA_VERSION) db.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
  if (fresh) { try { chmodSync(path, 0o640); } catch { /* best effort */ } }
  const now = (): string => new Date().toISOString();
  return {
    db,
    startRun: (runId, depth, machineId) => { db.query("INSERT OR REPLACE INTO device_runs (run_id, started_at, depth, machine_id) VALUES (?, ?, ?, ?)").run(runId, now(), depth, machineId); },
    finishRun: (runId, verdict) => { db.query("UPDATE device_runs SET finished_at=?, verdict=? WHERE run_id=?").run(now(), verdict, runId); },
    addFinding: (f) => { db.query("INSERT INTO device_findings (run_id, severity, code, subject, message, trace_id) VALUES (?, ?, ?, ?, ?, ?)").run(f.runId, f.severity, f.code, f.subject, f.message, f.traceId); },
    addComponents: (rows) => { const ins = db.query("INSERT INTO device_components (run_id, phase, kind, component_id, detail) VALUES (?, ?, ?, ?, ?)"); db.transaction(() => { for (const r of rows) ins.run(r.runId, r.phase, r.kind, r.id, r.detail); })(); },
    addEmail: (subject, status) => { db.query("INSERT INTO device_emails (at, subject, status) VALUES (?, ?, ?)").run(now(), subject, status); },
    flight: (r, keepRows = 2160) => {   // 6 h at one row per 10 s
      db.query("INSERT INTO device_flight (at, run_id, step, load1, cpu_c, mem_free_mib, devices) VALUES (?, ?, ?, ?, ?, ?, ?)").run(r.at, r.runId, r.step, r.load1, r.cpuC, r.memFreeMiB, r.devices);
      db.query("DELETE FROM device_flight WHERE id <= (SELECT MAX(id) FROM device_flight) - ?").run(keepRows);
    },
    setReadiness: (rows) => { const ins = db.query("INSERT OR REPLACE INTO op_readiness (component, state, since, observed_at, trend, signals_json, evidence) VALUES (?, ?, ?, ?, ?, ?, ?)"); db.transaction(() => { db.query("DELETE FROM op_readiness").run(); for (const r of rows) ins.run(r.component, r.state, r.since, r.observedAt, r.trend, r.signalsJson, r.evidence); })(); },
    close: () => db.close(),
  };
};

/** Read-only query helper for `device-ops sql`: refuses anything that is not a single SELECT/PRAGMA-free statement. */
export const isReadOnlySql = (sql: string): boolean => {
  const s = sql.trim().replace(/;+\s*$/, "");
  return /^(select|with)\b/i.test(s) && !s.includes(";") && !/\b(insert|update|delete|drop|alter|create|attach|pragma|replace|vacuum)\b/i.test(s);
};

export const querySql = (path: string, sql: string): readonly Record<string, unknown>[] => {
  if (!isReadOnlySql(sql)) throw new Error("only a single read-only SELECT is allowed");
  const read = (file: string): Record<string, unknown>[] => { const db = new Database(file, { readonly: true }); try { return db.query(sql).all() as Record<string, unknown>[]; } finally { db.close(); } };
  try { return read(path); } catch {
    // a reader without write access to the -wal/-shm files (group adm) works on a private copy
    const dir = mkdtempSync(join(tmpdir(), "dops-sql-"));
    try { for (const ext of ["", "-wal", "-shm"]) { try { copyFileSync(path + ext, join(dir, `l.db${ext}`)); } catch { /* absent */ } } return read(join(dir, "l.db")); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
};
