/** Long-running child processes that can be frozen and resumed (for the heat watchdog), with output kept in a log file. */
import { openSync } from "node:fs";

export interface Job { readonly name: string; readonly pid: number; readonly exited: Promise<number> }

const sig = (name: string, s: "STOP" | "CONT" | "TERM"): void => { try { Bun.spawnSync(["pkill", `-${s}`, "-x", name]); } catch { /* pkill missing */ } };

export const startJob = (name: string, cmd: string, args: readonly string[], logPath: string): Job => {
  const fd = openSync(logPath, "a");
  const p = Bun.spawn([cmd, ...args], { stdout: fd, stderr: fd });
  return { name, pid: p.pid, exited: p.exited };
};

export const LOAD_PROGRAMS = ["stress-ng", "memtester", "stressapptest", "fio"] as const;
export const freezeAll = (): void => { for (const n of LOAD_PROGRAMS) sig(n, "STOP"); };
export const resumeAll = (): void => { for (const n of LOAD_PROGRAMS) sig(n, "CONT"); };
export const killAll = (): void => { for (const n of LOAD_PROGRAMS) { sig(n, "CONT"); sig(n, "TERM"); } };
