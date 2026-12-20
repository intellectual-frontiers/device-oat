/** Long-running child processes that can be frozen and resumed (for the heat watchdog), with output kept in a log file. */
import { openSync } from "node:fs";

export interface Job { readonly name: string; readonly pid: number; readonly exited: Promise<number> }

const sig = (name: string, s: "STOP" | "CONT" | "TERM"): void => { try { Bun.spawnSync(["pkill", `-${s}`, "-f", `^${name}`]); } catch { /* pkill missing */ } };   // -f: stress-ng workers are named stress-ng-cpu, stress-ng-vm, ...

/** `deadlineMs`: a job that has not ended by then is killed (exit 124), so a dying disk or a stuck process can never hang the run. */
export const startJob = (name: string, cmd: string, args: readonly string[], logPath: string, deadlineMs = 0): Job => {
  const fd = openSync(logPath, "a");
  const p = Bun.spawn([cmd, ...args], { stdout: fd, stderr: fd });
  let timedOut = false;
  const timer = deadlineMs > 0 ? setTimeout(() => { timedOut = true; try { process.kill(p.pid, "SIGCONT"); process.kill(p.pid, "SIGKILL"); } catch { /* gone */ } }, deadlineMs) : null;
  const exited = p.exited.then((c) => { if (timer !== null) clearTimeout(timer); return timedOut ? 124 : c; });
  return { name, pid: p.pid, exited };
};

export const LOAD_PROGRAMS = ["stress-ng", "memtester", "stressapptest", "fio"] as const;
export const freezeAll = (): void => { for (const n of LOAD_PROGRAMS) sig(n, "STOP"); };
export const resumeAll = (): void => { for (const n of LOAD_PROGRAMS) sig(n, "CONT"); };
export const killAll = (): void => { for (const n of LOAD_PROGRAMS) { sig(n, "CONT"); sig(n, "TERM"); } };
