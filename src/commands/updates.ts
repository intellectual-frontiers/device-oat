/** Debian updates after the install: the result is always one plain sentence, kept in /var/device-oat/update-result. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../core/exec.ts";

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

const lastProblem = (text: string): string => text.split("\n").filter((l) => /^(E|W):/.test(l)).at(-1)?.slice(0, 160) ?? "see the installer log";

export const readUpdateResult = (varDir: string): string => { try { return readFileSync(join(varDir, "update-result"), "utf8").trim(); } catch { return ""; } };

/** Tries the update now (apt-get update, count, upgrade) and stores the sentence. Safe to call when the network is down. */
export const applyUpdates = async (varDir: string): Promise<string> => {
  const apt = (args: readonly string[], ms: number) => run("env", ["DEBIAN_FRONTEND=noninteractive", "LC_ALL=C", "apt-get", ...args], { timeoutMs: ms });
  const out = async (): Promise<UpdateOutcome> => {
    const u = await apt(["update"], 300_000);
    if (u.tag !== "ok") return { kind: "skipped", why: "apt-get update could not run or timed out; the machine may have no network" };
    if (u.value.code !== 0) return { kind: "failed", why: `apt-get update: ${lastProblem(`${u.value.stdout}\n${u.value.stderr}`)}` };
    const sim = await apt(["-s", "upgrade"], 120_000);
    const n = sim.tag === "ok" ? (sim.value.stdout.match(/^Inst /gm) ?? []).length : 0;
    if (n === 0) return { kind: "current" };
    const up = await apt(["-y", "-o", "Dpkg::Options::=--force-confold", "-o", "Dpkg::Options::=--force-confdef", "upgrade"], 900_000);
    if (up.tag !== "ok") return { kind: "failed", why: "apt-get upgrade could not run or timed out" };
    return up.value.code === 0 ? { kind: "upgraded", n } : { kind: "failed", why: `apt-get upgrade stopped: ${lastProblem(`${up.value.stdout}\n${up.value.stderr}`)}` };
  };
  const sentence = describeUpdate(await out());
  try { writeFileSync(join(varDir, "update-result"), `${sentence}\n`); } catch { /* read-only disk: the sentence is still returned */ }
  return sentence;
};

export const updateFileExists = (varDir: string): boolean => existsSync(join(varDir, "update-result"));
