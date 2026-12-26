/**
 * What the ledger offers to a reader on another machine (spec 032): every relation by name, kind, columns and purpose, as typed data. The estate library mounts a device through device-query and must know which relations exist, which are tables and which are views, and which are kept for the elevated role only, without guessing from a sample. The ledger's DDL, the osquery ATC fragment and this catalog are held in step by a test, so none can change alone. `bun src/ledger/contract.ts` rewrites src/install/osquery-atc.json from the catalog.
 *
 * @module
 */
import { writeFileSync } from "node:fs";

/** Raised only when a column is removed or changes meaning; adding a relation or a column does not raise it. A reader checks it before it mounts. */
export const LEDGER_CONTRACT_VERSION = 1;

export type ColumnType = "text" | "integer" | "real";
export interface LedgerColumn { readonly name: string; readonly type: ColumnType }
export type RelationKindOf = "table" | "view";
/** Who may read the rows: `reader` is the read-only login, `elevated` only the elevated role (device-query refuses the rest). */
export type RelationAudience = "reader" | "elevated";
export interface LedgerRelation {
  readonly name: `device_${string}` | `op_${string}`;
  readonly kind: RelationKindOf;
  /** One row per what, in words. */
  readonly grain: string;
  readonly purpose: string;
  readonly audience: RelationAudience;
  readonly columns: readonly LedgerColumn[];
}

const t = (name: string): LedgerColumn => ({ name, type: "text" });
const i = (name: string): LedgerColumn => ({ name, type: "integer" });
const r = (name: string): LedgerColumn => ({ name, type: "real" });

const controlColumns: readonly LedgerColumn[] = [t("run_id"), t("at"), t("control_id"), t("title"), t("result"), t("evidence"), t("nist80053"), t("iso27001"), t("soc2"), t("remediation")];
const snapshotColumns: readonly LedgerColumn[] = [t("run_id"), t("at"), t("query_name"), t("soc2"), i("row_count"), t("rows_json")];

// @satisfies 032-FR-001
export const LEDGER_RELATIONS: readonly LedgerRelation[] = [
  { name: "device_runs", kind: "table", grain: "one acceptance run", purpose: "When a run started and finished, how deep it went and its verdict.", audience: "reader", columns: [t("run_id"), t("started_at"), t("finished_at"), t("depth"), t("machine_id"), t("verdict")] },
  { name: "device_findings", kind: "table", grain: "one finding of a run", purpose: "What a run found wrong (fail) or doubtful (warn).", audience: "reader", columns: [t("run_id"), t("severity"), t("code"), t("subject"), t("message"), t("trace_id")] },
  { name: "device_components", kind: "table", grain: "one component seen in a phase of a run", purpose: "The parts of the machine before, during and after a run, to see a part that changed.", audience: "reader", columns: [t("run_id"), t("phase"), t("kind"), t("component_id"), t("detail")] },
  { name: "device_emails", kind: "table", grain: "one mail the machine queued", purpose: "Which mails were queued, sent or rejected.", audience: "reader", columns: [t("at"), t("subject"), t("status")] },
  { name: "device_flight", kind: "table", grain: "one sample of the flight recorder (a ring of the newest)", purpose: "Load, temperature and free memory during a run.", audience: "reader", columns: [t("at"), t("run_id"), t("step"), r("load1"), r("cpu_c"), i("mem_free_mib"), i("devices")] },
  { name: "device_controls", kind: "table", grain: "one control result in one comply run", purpose: "The history of every compliance control: result, evidence, framework ids (NIST, ISO, SOC 2) and the fix.", audience: "reader", columns: controlColumns },
  { name: "device_snapshots", kind: "table", grain: "one osquery pack query in one comply run", purpose: "What osquery saw, as JSON rows, with the SOC 2 criteria it evidences.", audience: "reader", columns: snapshotColumns },
  { name: "device_snapshots_restricted", kind: "table", grain: "one restricted query in one comply run", purpose: "Snapshots whose rows only the elevated role may read (password ageing).", audience: "elevated", columns: snapshotColumns },
  { name: "device_meta", kind: "table", grain: "one fact about this ledger or device", purpose: "Contract version, device-ops version, machine id, certificate fingerprint and expiry, when it rotated, when evidence was last ingested.", audience: "reader", columns: [t("key"), t("value"), t("at")] },
  { name: "device_views", kind: "table", grain: "one view this device contributes, by name and version", purpose: "The device's own SQL views (spec 032 FR-016): name, version, sha256 of the definition, purpose, columns and the one read-only SELECT. A gatherer imports one only after a person approved that exact sha256.", audience: "reader", columns: [t("name"), i("version"), t("sha256"), t("purpose"), t("columns_json"), t("sql")] },
  { name: "device_expected", kind: "table", grain: "one control or snapshot query the device must evidence", purpose: "What evidence is expected, so a query can tell evidence that is missing from evidence that is fine.", audience: "reader", columns: [t("kind"), t("name"), t("soc2")] },
  // @satisfies 033-FR-008
  { name: "op_readiness", kind: "table", grain: "one component of the device, and the device itself", purpose: "Continuous operational readiness (spec 033): state (ready, degraded, at-risk, failed, unknown), since when, trend, and the signals that explain it, as JSON.", audience: "reader", columns: [t("component"), t("state"), t("since"), t("observed_at"), t("trend"), t("signals_json"), t("evidence")] },
  { name: "op_readiness_attention", kind: "view", grain: "one component that is not ready", purpose: "What needs a look now, without a filter in the query.", audience: "reader", columns: [t("component"), t("state"), t("since"), t("observed_at"), t("trend"), t("signals_json"), t("evidence")] },
  { name: "device_controls_latest", kind: "view", grain: "one control, its newest result", purpose: "The current state of every control, without a window function in the query.", audience: "reader", columns: controlColumns },
  { name: "device_failing", kind: "view", grain: "one control whose newest result is not pass", purpose: "What is wrong now (fail or unknown).", audience: "reader", columns: controlColumns },
  { name: "device_coverage", kind: "view", grain: "one expected control or snapshot query", purpose: "Expected evidence with the time and result of the newest one; last_at is null where none was ever collected.", audience: "reader", columns: [t("kind"), t("name"), t("soc2"), t("last_at"), t("last_result"), i("rows")] },
];

/** The file `ledger-contract.json` that every release publishes beside the binaries (spec 032 FR-015): the contract version and every relation with its typed columns, so a gatherer generates its own typed copy from it and never reads this source. */
export interface LedgerContractFile {
  readonly schema: "ledger-contract";
  readonly version: number;
  readonly relations: readonly { readonly name: string; readonly kind: RelationKindOf; readonly grain: string; readonly purpose: string; readonly audience: RelationAudience; readonly columns: readonly LedgerColumn[] }[];
}
// @satisfies 032-FR-015
export const contractFile = (): LedgerContractFile => ({ schema: "ledger-contract", version: LEDGER_CONTRACT_VERSION, relations: LEDGER_RELATIONS.map((r) => ({ name: r.name, kind: r.kind, grain: r.grain, purpose: r.purpose, audience: r.audience, columns: r.columns })) });
export const CONTRACT_FILE_PATH = "schema/ledger-contract.json";

/** The osquery ATC fragment of the catalog: every relation is exposed in place, read from the ledger file. */
export const atcFragment = (): { readonly auto_table_construction: { readonly [name: string]: { readonly query: string; readonly path: string; readonly columns: readonly string[]; readonly platform: "linux" } } } => ({
  auto_table_construction: Object.fromEntries(LEDGER_RELATIONS.map((rel) => { const cols = rel.columns.map((c) => c.name); return [rel.name, { query: `select ${cols.join(", ")} from ${rel.name}`, path: "@LEDGER@", columns: cols, platform: "linux" as const }]; })),
});

if (import.meta.main) {
  writeFileSync(new URL("../install/osquery-atc.json", import.meta.url), `${JSON.stringify(atcFragment(), null, 2)}\n`);
  writeFileSync(new URL(`../../${CONTRACT_FILE_PATH}`, import.meta.url), `${JSON.stringify(contractFile(), null, 2)}\n`);
  console.log(`${LEDGER_RELATIONS.length} relations written to src/install/osquery-atc.json and ${CONTRACT_FILE_PATH}`);
}
