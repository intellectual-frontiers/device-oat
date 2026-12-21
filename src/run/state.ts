/** Run state as a sum type, persisted atomically so a crash or power cut leaves a record of where the run was. (Spec 004) */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { anyRecord, num, object, str, type Decoder } from "../core/decode.ts";
import { assertNever, err, ok } from "../core/result.ts";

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

const STEPS: readonly Step[] = ["inventory", "smart-before", "wipe", "memory", "cpu", "disks", "smart-after", "verdict", "report"];
const stepOf: Decoder<Step> = (u, p = "$") => { const s = STEPS.find((x) => x === u); return s === undefined ? err({ path: p, expected: STEPS.join("|"), got: String(u) }) : ok(s); };

/** The one place a state file's JSON becomes a RunState: anything that is not exactly one of the four shapes is refused. */
export const decodeState: Decoder<RunState> = (u, p = "$") => {
  const rec = anyRecord(u, p);
  if (rec.tag === "err") return rec;
  const tag = rec.value["tag"];
  const step = (k: string) => stepOf(rec.value[k], `${p}.${k}`);
  switch (tag) {
    case "pending": { const r = object({ runId: str })(u, p); return r.tag === "err" ? r : ok({ tag: "pending", runId: r.value.runId }); }
    case "running": {
      const r = object({ runId: str, since: str, heartbeat: str })(u, p); const st = step("step");
      return r.tag === "err" ? r : st.tag === "err" ? st : ok({ tag: "running", runId: r.value.runId, step: st.value, since: r.value.since, heartbeat: r.value.heartbeat });
    }
    case "finished": { const r = object({ runId: str, at: str, verdict: str })(u, p); return r.tag === "err" ? r : ok({ tag: "finished", runId: r.value.runId, at: r.value.at, verdict: r.value.verdict }); }
    case "crashed": {
      const r = object({ runId: str, lastHeartbeat: str, count: num })(u, p); const st = step("step");
      return r.tag === "err" ? r : st.tag === "err" ? st : ok({ tag: "crashed", runId: r.value.runId, step: st.value, lastHeartbeat: r.value.lastHeartbeat, count: r.value.count });
    }
    default: return err({ path: `${p}.tag`, expected: "pending|running|finished|crashed", got: String(tag) });
  }
};

export const loadState = (path: string): RunState | null => {
  try { const r = decodeState(JSON.parse(readFileSync(path, "utf8"))); return r.tag === "ok" ? r.value : null; } catch { return null; }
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
