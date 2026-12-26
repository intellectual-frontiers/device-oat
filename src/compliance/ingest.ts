/**
 * Puts the compliance evidence that root collected (the chained records of `device-ops comply`) into the ledger, so it can be asked for with SQL: `device_controls` holds each control's result, `device_snapshots` what osquery saw. The chained files stay the record of proof; the ledger is the way to read it. Running it twice changes nothing.
 *
 * @module
 */
import { existsSync, readFileSync } from "node:fs";
import { openLedger } from "../ledger/ledger.ts";
import { compactEvidence } from "../ledger/retention.ts";
import { type MetaFacts, systemMetaFacts, writeMeta } from "../ledger/meta.ts";
import { criteriaOfControl, criteriaOfQuery, restrictedQueries } from "./soc2.ts";

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strs = (v: unknown): readonly string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const iso = (nano: unknown): string => { const n = Number(str(nano).slice(0, -6)); return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : ""; };

export type Ingested = { readonly controls: number; readonly snapshots: number };

const records = (file: string): readonly { readonly at: string; readonly a: Obj }[] => {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((l) => {
    if (l === "") return [];
    try { const j: unknown = JSON.parse(l); return isObj(j) && isObj(j["attributes"]) ? [{ at: iso(j["timeUnixNano"]), a: j["attributes"] }] : []; } catch { return []; }
  });
};

/** Reads the two evidence files and inserts what the ledger does not hold yet. */
export const ingestEvidence = (ledgerPath: string, checksFile: string, snapshotFile: string, facts: MetaFacts = systemMetaFacts()): Ingested => {
  const led = openLedger(ledgerPath);
  try {
    let controls = 0, snapshots = 0;
    const insControl = led.db.query("INSERT OR IGNORE INTO device_controls (run_id, at, control_id, title, result, evidence, nist80053, iso27001, soc2, remediation) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const insSnap = (table: string) => led.db.query(`INSERT OR IGNORE INTO ${table} (run_id, at, query_name, soc2, row_count, rows_json) VALUES (?, ?, ?, ?, ?, ?)`);
    const normal = insSnap("device_snapshots"), restricted = insSnap("device_snapshots_restricted");
    led.db.transaction(() => {
      for (const { at, a } of records(checksFile)) {
        if (a["event"] !== "compliance.check") continue;
        const nist = strs(a["control.nist80053"]);
        controls += Number(insControl.run(str(a["run.id"]), at, str(a["control.id"]), str(a["title"]), str(a["result"]), str(a["evidence"]), nist.join(","), strs(a["control.iso27001"]).join(","), criteriaOfControl(nist).join(","), str(a["remediation"])).changes);
      }
      for (const { at, a } of records(snapshotFile)) {
        if (a["event"] !== "osquery.snapshot") continue;
        const name = str(a["query"]);
        const insert = restrictedQueries.has(name) ? restricted : normal;
        snapshots += Number(insert.run(str(a["run.id"]), at, name, criteriaOfQuery(name).join(","), Number(a["rows"] ?? 0), str(a["data"])).changes);
      }
    })();
    writeMeta(led.db, facts); compactEvidence(led.db);
    return { controls, snapshots };
  } finally { led.close(); }
};
