/** Run state as a sum type, persisted atomically so a crash or power cut leaves a record of where the run was. (Spec 004) */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { assertNever } from "../core/result.ts";

export type Step = "inventory" | "smart-before" | "wipe" | "memory" | "cpu" | "disks" | "smart-after" | "verdict" | "report";

export type RunState =
  | { readonly tag: "pending"; readonly runId: string }
  | { readonly tag: "running"; readonly runId: string; readonly step: Step; readonly since: string; readonly heartbeat: string }
  | { readonly tag: "finished"; readonly runId: string; readonly at: string; readonly verdict: string }
  | { readonly tag: "crashed"; readonly runId: string; readonly step: Step; readonly lastHeartbeat: string; readonly count: number };

/** write, fsync, rename: the file is always either the old or the new complete state. */
export const writeAtomic = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  const fd = openSync(tmp, "w");
  try { writeSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, path);
};

export const saveState = (path: string, s: RunState): void => writeAtomic(path, JSON.stringify(s));

export const loadState = (path: string): RunState | null => {
  try { return JSON.parse(readFileSync(path, "utf8")) as RunState; } catch { return null; }
};

/** What the next boot should do about a state file it finds. */
export type Recovery =
  | { readonly tag: "nothing" }
  | { readonly tag: "died-during"; readonly step: Step; readonly lastHeartbeat: string; readonly crashes: number }
  | { readonly tag: "resume-after-crash"; readonly skip: readonly Step[] };

export const recover = (s: RunState | null): Recovery => {
  if (s === null) return { tag: "nothing" };
  switch (s.tag) {
    case "pending": case "finished": return { tag: "nothing" };
    case "running": return { tag: "died-during", step: s.step, lastHeartbeat: s.heartbeat, crashes: 1 };
    case "crashed": return s.count >= 2 ? { tag: "resume-after-crash", skip: [s.step] } : { tag: "died-during", step: s.step, lastHeartbeat: s.lastHeartbeat, crashes: s.count + 1 };
    default: return assertNever(s, "RunState");
  }
};
