/**
 * Views a device contributes (spec 032 FR-016): a service on a machine (a database, a mail relay) brings the one SELECT that answers a question only it can answer, with a name, a version, typed columns and the sha256 of the whole definition. The estate imports a view only after a person approved that exact hash, so a changed definition is a new hash and a new yes. The device checks each view before it announces it, and the estate checks it again at approval.
 *
 * A view is a JSON file in `~/.config/device-ops/views/` of the operations account. This module is pure except `loadViews`.
 *
 * @module
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { err, ok, type Result } from "../core/result.ts";
import { type ColumnType, type LedgerColumn } from "./contract.ts";
import { isReadOnlySql } from "./ledger.ts";

/** Views of a service carry `svc_`; `device_` and `op_` belong to the contract and is never contributed. */
export type ViewName = `svc_${string}`;
export const isViewName = (s: string): s is ViewName => /^svc_[a-z][a-z0-9_]{1,62}$/.test(s);

export interface DeviceView {
  readonly name: ViewName;
  readonly version: number;
  /** One read-only SELECT over osquery tables and ledger relations, bounded by a LIMIT. */
  readonly sql: string;
  readonly columns: readonly LedgerColumn[];
  readonly purpose: string;
  /** sha256 over name, version, columns and sql: the thing a person approves. */
  readonly sha256: string;
}

/** The part of a view that a person writes; the hash is made from it. */
export type DeviceViewSource = Omit<DeviceView, "sha256">;

/** What is announced: everything but nothing secret. The sql travels so that the estate can check it at approval. */
export type ViewAnnouncement = DeviceView;

export const MAX_VIEW_ROWS = 10_000;
/** The osquery tables that read the network or arbitrary files and so are never served (the same ones device-query refuses). */
const DENIED_TABLES: readonly string[] = ["curl", "curl_certificate", "yara", "yara_events", "carves"];

/** Pure: the hash of a view's definition. */
export const viewHash = (v: DeviceViewSource): string => createHash("sha256").update(JSON.stringify({ name: v.name, version: v.version, columns: v.columns, sql: v.sql.trim() })).digest("hex");

/** Pure: why a view's SQL may not run on a device, or null. A view is one read-only SELECT, bounded by a LIMIT of at most MAX_VIEW_ROWS, over no denied table. */
export const guardViewSql = (sql: string): string | null => {
  if (!isReadOnlySql(sql)) return "it is not a single read-only SELECT";
  const limit = /\blimit\s+(\d+)\s*$/i.exec(sql.trim().replace(/;+\s*$/, ""));
  if (limit === null) return "it has no LIMIT at the end, so its size is not bounded";
  if (Number(limit[1]) > MAX_VIEW_ROWS) return `its LIMIT is above ${MAX_VIEW_ROWS}`;
  for (const t of DENIED_TABLES) if (new RegExp(`\\b${t}\\b`, "i").test(sql)) return `it reads the table ${t}, which a device never serves`;
  return null;
};

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isColumnType = (v: unknown): v is ColumnType => v === "text" || v === "integer" || v === "real";

/** Parses a view definition (the file's JSON); the error names the field. The hash in the file, when there is one, must equal the computed one. */
// @satisfies 032-FR-016
export const parseDeviceView = (v: unknown): Result<DeviceView, string> => {
  if (!isObj(v)) return err("a view is not an object");
  const name = v["name"], version = v["version"], sql = v["sql"], purpose = v["purpose"], cols = v["columns"];
  if (typeof name !== "string" || !isViewName(name)) return err("view.name must be svc_ and lower-case words");
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return err(`${name}: version must be a whole number from 1`);
  if (typeof sql !== "string" || sql.trim() === "") return err(`${name}: sql is missing`);
  if (typeof purpose !== "string" || purpose.trim() === "") return err(`${name}: purpose is missing`);
  if (!Array.isArray(cols) || cols.length === 0) return err(`${name}: columns must list at least one column`);
  const columns: LedgerColumn[] = [];
  for (const c of cols) { if (!isObj(c) || typeof c["name"] !== "string" || !/^[a-z][a-z0-9_]*$/.test(c["name"]) || !isColumnType(c["type"])) return err(`${name}: a column needs a lower-case name and a type of text, integer or real`); columns.push({ name: c["name"], type: c["type"] }); }
  const why = guardViewSql(sql); if (why !== null) return err(`${name}: refused, ${why}`);
  const source: DeviceViewSource = { name, version, sql: sql.trim(), columns, purpose: purpose.trim() };
  const sha256 = viewHash(source);
  if (v["sha256"] !== undefined && v["sha256"] !== sha256) return err(`${name}: sha256 in the file is not the hash of the definition (${sha256})`);
  return ok({ ...source, sha256 });
};

export interface LoadedViews { readonly views: readonly DeviceView[]; readonly refused: readonly { readonly file: string; readonly why: string }[] }

/** Reads every `*.json` in the directory; a bad file is listed as refused, never fatal, and two files for one name and version keep the first. */
export const loadViews = (dir: string): LoadedViews => {
  let files: readonly string[] = []; try { files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort(); } catch { return { views: [], refused: [] }; }
  const views: DeviceView[] = [], refused: { file: string; why: string }[] = [];
  for (const f of files) {
    let j: unknown; try { j = JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { refused.push({ file: f, why: "not JSON" }); continue; }
    const r = parseDeviceView(j);
    if (r.tag === "err") { refused.push({ file: f, why: r.error }); continue; }
    if (views.some((x) => x.name === r.value.name && x.version === r.value.version)) { refused.push({ file: f, why: `${r.value.name} version ${r.value.version} is defined twice` }); continue; }
    views.push(r.value);
  }
  return { views, refused };
};
