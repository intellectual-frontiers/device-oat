/**
 * What readiness keeps between runs (spec 033 FR-010): the tracked states and the history of readings, as two files in the account's state folder.
 *
 * @module
 */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { err, ok, type Result } from "../core/result.ts";
import { type Tracked, isTracked } from "./machine.ts";
import { COMPONENTS, type Component, type Facts, type Seen, isSeen } from "./model.ts";

export const HISTORY_FILE = "readiness-history.jsonl";
export const STATE_FILE = "readiness-state.json";
export const BANNER_FILE = "readiness.banner";
export const OSCAL_FILE = "readiness.oscal.json";
export const HISTORY_KEEP = 3000;
export const STORE_VERSION = 1;

export interface Store { readonly recordVersion: typeof STORE_VERSION; readonly updatedAt: string; readonly overall: Seen; readonly components: Readonly<Partial<Record<Component, Tracked>>> }
export const emptyStore: Store = { recordVersion: STORE_VERSION, updatedAt: "", overall: "unknown", components: {} };

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Reads the state file's JSON; the error names the field. */
export const parseReadinessStore = (v: unknown): Result<Store, string> => {
  if (!isObj(v)) return err("readiness state is not an object");
  if (v["recordVersion"] !== STORE_VERSION) return err(`readiness state recordVersion ${String(v["recordVersion"])} is not understood`);
  const c = v["components"];
  if (typeof v["updatedAt"] !== "string" || !isSeen(v["overall"]) || !isObj(c)) return err("readiness state is malformed");
  const out: Partial<Record<Component, Tracked>> = {};
  for (const k of COMPONENTS) { const t = c[k]; if (t === undefined) continue; if (!isTracked(t)) return err(`readiness state.components.${k} is wrong`); out[k] = t; }
  return ok({ recordVersion: STORE_VERSION, updatedAt: v["updatedAt"], overall: v["overall"], components: out });
};

export const readStore = (dir: string): Store => {
  try { const r = parseReadinessStore(JSON.parse(readFileSync(join(dir, STATE_FILE), "utf8"))); return r.tag === "ok" ? r.value : emptyStore; } catch { return emptyStore; }
};

/** Writes a file whole or not at all, and flushes it. */
export const writeAtomic = (path: string, text: string, mode = 0o600): void => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp`;
  const fd = openSync(tmp, "w", mode);
  try { writeSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, path);
};

export const writeStore = (dir: string, s: Store): void => { mkdirSync(dir, { recursive: true, mode: 0o700 }); writeAtomic(join(dir, STATE_FILE), `${JSON.stringify(s)}\n`); };

const isFacts = (v: unknown): v is Facts => isObj(v) && v["recordVersion"] === 1 && typeof v["at"] === "string" && Array.isArray(v["drives"]) && Array.isArray(v["nics"]);

/** The history, oldest first; a line that is not a reading is skipped. */
export const readHistory = (dir: string): readonly Facts[] => {
  let t = ""; try { t = readFileSync(join(dir, HISTORY_FILE), "utf8"); } catch { return []; }
  const out: Facts[] = [];
  for (const l of t.split("\n")) { if (l === "") continue; try { const j: unknown = JSON.parse(l); if (isFacts(j)) out.push(j); } catch { /* a torn last line */ } }
  return out;
};

/** Appends a reading and keeps the newest HISTORY_KEEP. */
export const appendHistory = (dir: string, f: Facts, keep: number = HISTORY_KEEP): void => {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const all = [...readHistory(dir), f].slice(-keep);
  writeAtomic(join(dir, HISTORY_FILE), `${all.map((x) => JSON.stringify(x)).join("\n")}\n`);
};
