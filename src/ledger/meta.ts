/**
 * The facts a gatherer reads about a ledger before it trusts the rest (spec 032): the contract version, which device-ops wrote it, the machine, the certificate it must pin and when that rotated, and what evidence the device is expected to hold. Written whenever evidence is ingested, so it is never older than the evidence.
 *
 * @module
 */
import { readFileSync } from "node:fs";
import { baseline } from "../compliance/controls.ts";
import { criteriaOfControl, queryCriteria } from "../compliance/soc2.ts";
import { type TlsInfo, readTlsInfo } from "../install/tls.ts";
import { VERSION } from "../version.ts";
import { HOME } from "../update/sudoers.ts";
import { LEDGER_CONTRACT_VERSION } from "./contract.ts";
import { type DeviceView, loadViews } from "./views.ts";

/** Where the account keeps the views its services contribute (spec 032 FR-016). */
export const VIEWS_DIR: string = `${HOME}/.config/device-ops/views`;

/** The part of a SQLite database that `writeMeta` uses (bun:sqlite's Database has it). */
export interface MetaDb { query(sql: string): { run(...bindings: string[]): unknown }; transaction(body: () => void): () => void }

/** What is known of the device itself when the meta is written. */
export interface MetaFacts { readonly machineId: string; readonly deviceOpsVersion: string; readonly tls: TlsInfo; /** The views this device contributes; none when absent. */ readonly views?: readonly DeviceView[] }

/** The stable keys of `device_meta`. */
export const META_KEYS = ["ledger_contract_version", "device_ops_version", "machine_id", "tls_fingerprint_sha256", "tls_not_after", "tls_previous_fingerprint_sha256", "tls_rotated_at", "evidence_ingested_at"] as const;
export type MetaKey = (typeof META_KEYS)[number];

export const systemMetaFacts = (): MetaFacts => {
  let machineId = ""; try { machineId = readFileSync("/etc/machine-id", "utf8").trim(); } catch { /* not a systemd machine */ }
  return { machineId, deviceOpsVersion: VERSION, tls: readTlsInfo(), views: loadViews(VIEWS_DIR).views };
};

/** Pure: the rows of `device_meta` for these facts. */
export const metaRows = (f: MetaFacts, now: string): readonly { readonly key: MetaKey; readonly value: string }[] => [
  { key: "ledger_contract_version", value: String(LEDGER_CONTRACT_VERSION) }, { key: "device_ops_version", value: f.deviceOpsVersion }, { key: "machine_id", value: f.machineId },
  { key: "tls_fingerprint_sha256", value: f.tls.fingerprintSha256 }, { key: "tls_not_after", value: f.tls.notAfter }, { key: "tls_previous_fingerprint_sha256", value: f.tls.previousFingerprintSha256 }, { key: "tls_rotated_at", value: f.tls.rotatedAt },
  { key: "evidence_ingested_at", value: now },
];

/** Pure: the evidence a device is expected to hold: every baseline control and every query that has SOC 2 criteria. */
export interface ExpectedRow { readonly kind: "control" | "snapshot"; readonly name: string; readonly soc2: string }
export const expectedRows = (): readonly ExpectedRow[] => [
  ...baseline.map((c): ExpectedRow => ({ kind: "control", name: `${c.id}`, soc2: criteriaOfControl(c.nist80053).join(",") })),
  ...Object.entries(queryCriteria).map(([name, criteria]): ExpectedRow => ({ kind: "snapshot", name, soc2: criteria.join(",") })),
];

/** Writes both into a ledger database, replacing what was there. Running it twice changes nothing but the time. */
// @satisfies 032-FR-002
export const writeMeta = (db: MetaDb, facts: MetaFacts = systemMetaFacts(), now: string = new Date().toISOString()): void => {
  const meta = db.query("INSERT OR REPLACE INTO device_meta (key, value, at) VALUES (?, ?, ?)"), exp = db.query("INSERT OR REPLACE INTO device_expected (kind, name, soc2) VALUES (?, ?, ?)");
  db.transaction(() => {
    for (const r of metaRows(facts, now)) meta.run(r.key, r.value, now);
    db.query("DELETE FROM device_expected").run();
    for (const e of expectedRows()) exp.run(e.kind, e.name, e.soc2);
    db.query("DELETE FROM device_views").run();
    const ins = db.query("INSERT INTO device_views (name, version, sha256, purpose, columns_json, sql) VALUES (?, ?, ?, ?, ?, ?)");
    for (const v of facts.views ?? []) ins.run(v.name, String(v.version), v.sha256, v.purpose, JSON.stringify(v.columns), v.sql);
  })();
};
