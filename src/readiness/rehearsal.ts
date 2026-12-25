/**
 * Reboot rehearsals (spec 033 FR-015): before a rehearsal the daemons that are running are noted; after it the next readiness run compares the boot (its length, the daemons that did not return, whether the stop was seen as clean) with the last rehearsal. A machine that cannot restart on purpose is not ready for the day it must.
 *
 * @module
 */
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { run } from "../core/exec.ts";
import { writeAtomic } from "./store.ts";

export const PENDING_FILE = "reboot-rehearsal-pending.json";
export const LAST_FILE = "reboot-rehearsal-last.json";
/** A boot this much slower than the last rehearsal is a finding. */
export const SLOWER_BY = 1.5;

export interface Pending { readonly at: string; readonly bootId: string; readonly daemons: readonly string[] }
export interface RehearsalResult { readonly at: string; readonly bootSeconds: number | null; readonly cleanStop: boolean; readonly missing: readonly string[]; readonly previousBootSeconds: number | null }

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): readonly string[] | null => (Array.isArray(v) && v.every((x) => typeof x === "string") ? v.flatMap((x) => (typeof x === "string" ? [x] : [])) : null);

const readJson = (path: string): unknown => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } };
export const readPending = (dir: string): Pending | null => {
  const j = readJson(join(dir, PENDING_FILE)); const d = isObj(j) ? strings(j["daemons"]) : null;
  return isObj(j) && typeof j["at"] === "string" && typeof j["bootId"] === "string" && d !== null ? { at: j["at"], bootId: j["bootId"], daemons: d } : null;
};
export const readLast = (dir: string): RehearsalResult | null => {
  const j = readJson(join(dir, LAST_FILE)); const m = isObj(j) ? strings(j["missing"]) : null;
  if (!isObj(j) || typeof j["at"] !== "string" || typeof j["cleanStop"] !== "boolean" || m === null) return null;
  const n = (v: unknown): number | null => (typeof v === "number" ? v : null);
  return { at: j["at"], bootSeconds: n(j["bootSeconds"]), cleanStop: j["cleanStop"], missing: m, previousBootSeconds: n(j["previousBootSeconds"]) };
};

/** The daemons running now that are enabled to start at boot: what a reboot should bring back. */
export const runningDaemons = async (): Promise<readonly string[]> => {
  const running = await run("systemctl", ["list-units", "--type=service", "--state=active", "--plain", "--no-legend"], { timeoutMs: 15_000 });
  const enabled = await run("systemctl", ["list-unit-files", "--type=service", "--state=enabled", "--plain", "--no-legend"], { timeoutMs: 15_000 });
  if (running.tag !== "ok" || enabled.tag !== "ok") return [];
  const en = new Set(enabled.value.stdout.split("\n").map((l) => l.trim().split(/\s+/)[0] ?? ""));
  return running.value.stdout.split("\n").flatMap((l) => { const [u, , , sub] = l.trim().split(/\s+/); return u !== undefined && sub === "running" && en.has(u) ? [u] : []; });
};

/** Seconds the last boot took (kernel and user space), from `systemd-analyze time`. */
export const bootSecondsOf = (analyze: string): number | null => {
  const t = /=\s*(?:(\d+)min\s*)?([0-9.]+)s/.exec(analyze);
  return t === null ? null : Math.round(((t[1] === undefined ? 0 : Number(t[1]) * 60) + Number(t[2])) * 10) / 10;
};

export const noteRehearsal = async (dir: string, at: string, bootId: string): Promise<Pending> => {
  const p: Pending = { at, bootId, daemons: await runningDaemons() };
  writeAtomic(join(dir, PENDING_FILE), `${JSON.stringify(p)}\n`);
  return p;
};

/** What a rehearsal found: pure. `cleanStop` is whether the boot ledger saw the stop as commanded. */
export const judgeRehearsal = (pending: Pending, at: string, runningNow: readonly string[], cleanStop: boolean, bootSeconds: number | null, last: RehearsalResult | null): RehearsalResult =>
  ({ at, bootSeconds, cleanStop, missing: pending.daemons.filter((d) => !runningNow.includes(d)), previousBootSeconds: last?.bootSeconds ?? null });

/** After a boot: if a rehearsal is pending and the machine has a new boot, judge it, keep the result and clear the note. Returns the last result either way. */
export const settleRehearsal = async (dir: string, at: string, bootId: string, cleanStop: boolean): Promise<RehearsalResult | null> => {
  const pending = readPending(dir), last = readLast(dir);
  if (pending === null || pending.bootId === bootId) return last;
  const a = await run("systemd-analyze", ["time"], { timeoutMs: 20_000 });
  const result = judgeRehearsal(pending, at, await runningDaemons(), cleanStop, a.tag === "ok" ? bootSecondsOf(a.value.stdout) : null, last);
  writeAtomic(join(dir, LAST_FILE), `${JSON.stringify(result)}\n`);
  rmSync(join(dir, PENDING_FILE), { force: true });
  return result;
};
