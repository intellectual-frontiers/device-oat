/** Package updates with whatever package manager the distribution has: the result is always one plain sentence, kept in the state directory as update-result. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../core/exec.ts";
import { resolveTool, withSystemPath } from "./guard.ts";
import { countPending, detectManager } from "../install/pkgmgr.ts";

export type UpdateOutcome =
  | { readonly kind: "upgraded"; readonly n: number }
  | { readonly kind: "current" }
  | { readonly kind: "failed"; readonly why: string }
  | { readonly kind: "skipped"; readonly why: string };

const assertNever = (x: never): never => { throw new Error(`unhandled ${JSON.stringify(x)}`); };

/** The sentence shown on the screen, in mails and reports. Pure. */
export const describeUpdate = (o: UpdateOutcome): string => {
  switch (o.kind) {
    case "upgraded": return `${o.n} packages upgraded`;
    case "current": return "already current (no package updates were waiting)";
    case "failed": return `FAILED: ${o.why}`;
    case "skipped": return `SKIPPED: ${o.why}`;
    default: return assertNever(o);
  }
};

/** Whether a stored sentence means the update still has to be tried. */
export const needsRetry = (sentence: string): boolean => /^(FAILED|SKIPPED)/.test(sentence.trim());

const lastProblem = (text: string): string => text.split("\n").filter((l) => /^(E|W|error|Error)[: ]/.test(l)).at(-1)?.slice(0, 160) ?? "see the package manager's own output";

export const readUpdateResult = (varDir: string): string => { try { return readFileSync(join(varDir, "update-result"), "utf8").trim(); } catch { return ""; } };

/** Tries the update now (refresh, count, upgrade) and stores the sentence. Safe to call when the network is down. */
export const applyUpdates = async (varDir: string): Promise<string> => {
  const m = detectManager((p) => resolveTool(p, withSystemPath(process.env["PATH"])) !== null);
  const out = async (): Promise<UpdateOutcome> => {
    if (m === null) return { kind: "skipped", why: "no known package manager (apt, dnf, zypper or pacman) on this machine" };
    const go = (argv: readonly string[], ms: number) => run("env", [...m.env, ...argv], { timeoutMs: ms });
    if (m.refresh !== null) {
      const u = await go(m.refresh, 300_000);
      if (u.tag !== "ok") return { kind: "skipped", why: `${m.name} could not refresh or timed out; the machine may have no network` };
      if (u.value.code !== 0) return { kind: "failed", why: `${m.name} refresh: ${lastProblem(`${u.value.stdout}\n${u.value.stderr}`)}` };
    }
    const sim = await go(m.pending, 120_000);
    const n = sim.tag === "ok" ? countPending(m, sim.value.stdout) : 0;
    if (n === 0) return { kind: "current" };
    const up = await go(m.upgrade, 900_000);
    if (up.tag !== "ok") return { kind: "failed", why: `${m.name} upgrade could not run or timed out` };
    return up.value.code === 0 ? { kind: "upgraded", n } : { kind: "failed", why: `${m.name} upgrade stopped: ${lastProblem(`${up.value.stdout}\n${up.value.stderr}`)}` };
  };
  const sentence = describeUpdate(await out());
  try { writeFileSync(join(varDir, "update-result"), `${sentence}\n`); } catch { /* read-only disk: the sentence is still returned */ }
  return sentence;
};

export const updateFileExists = (varDir: string): boolean => existsSync(join(varDir, "update-result"));
