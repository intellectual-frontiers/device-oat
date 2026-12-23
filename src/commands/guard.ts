/** Scheduled runs (cron, anacron) must never fail silently: full PATH, a failed run is closed and mailed, and a soak is retried. */
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { ACCOUNT } from "../update/sudoers.ts";
import { join } from "node:path";
import { type Paths } from "../core/paths.ts";
import { loadState, saveState } from "../run/state.ts";
import { parseMailConf } from "../mail/mail.ts";
import { deliver } from "../mail/outbox.ts";
import { subjectFor } from "../mail/subject.ts";
import { liveAddresses } from "../mail/compose.ts";
import { readFileSync } from "node:fs";
import { endProbation, rollbackIfProbation } from "../update/selfupdate.ts";
import { sendNotice } from "./notice.ts";

const SYSTEM_DIRS = ["/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"] as const;

// @satisfies 023-FR-001
/** cron starts programs with PATH=/usr/bin:/bin; the tools device-ops uses (memtester, smartctl, nvme, dmidecode) live in /usr/sbin. The standard system directories are always searched, in this order, after whatever was given. */
export const withSystemPath = (path: string | undefined): string => {
  const given = (path ?? "").split(":").filter((d) => d !== "");
  return [...new Set([...given, ...SYSTEM_DIRS])].join(":");
};

/** The newest run directory, when its state says it is still running. */
const runningRun = (paths: Paths): { readonly id: string; readonly statePath: string } | null => {
  try {
    const id = readdirSync(paths.runs).sort().at(-1); if (id === undefined) return null;
    const statePath = join(paths.runs, id, "state.json"); const st = loadState(statePath);
    return st !== null && st.tag === "running" ? { id, statePath } : null;
  } catch { return null; }
};

// @satisfies 023-FR-002
/** Runs a scheduled test. If it throws: the run is closed (not left "running"), a soak marker is put back so the next night retries, and a FAILED mail is sent. */
export const guardedRun = async (paths: Paths, label: string, retryMarker: string | null, run: () => Promise<number>): Promise<number> => {
  try { const code = await run(); endProbation(paths); return code; }   // @satisfies 024-FR-006
  catch (e: unknown) {
    const rb = rollbackIfProbation(paths, Date.now());
    if (rb !== null) await sendNotice(paths, "SELF-UPDATE ROLLED BACK", `The scheduled ${label} failed after the update ${rb.from} -> ${rb.to}, so ${rb.from} was restored: ${e instanceof Error ? e.message : String(e)}`);
    const why = e instanceof Error ? e.message : String(e);
    const r = runningRun(paths);
    if (r !== null) { try { saveState(r.statePath, { tag: "finished", runId: r.id, at: new Date().toISOString(), verdict: "controller-error" }); } catch { /* best effort */ } }
    try { rmSync(join(paths.var, "test.lock"), { force: true }); } catch { /* none */ }
    if (retryMarker !== null) { try { writeFileSync(retryMarker, `${new Date().toISOString()} retry after: ${why.slice(0, 200)}`); } catch { /* none */ } }
    console.error(`${label} FAILED: ${why}`);
    const mail = (() => { try { const c = parseMailConf(readFileSync(paths.mailConf, "utf8")); return c.tag === "ok" ? c.value : null; } catch { return null; } })();
    const retry = retryMarker !== null ? "It will be tried again tonight." : "It runs again at its next schedule.";
    await deliver(paths.var, mail, subjectFor(`${label.toUpperCase()} FAILED`, hostname(), liveAddresses()), `The scheduled ${label} could not run: ${why}\n\nThe machine's earlier verdict is unchanged. ${retry} Look at it with: ssh ${ACCOUNT}@<address> device-ops oat logs\n\n(${existsSync("/etc/device-ops/mail.conf") ? "mail configured" : "no mail.conf"})`, () => undefined, 0, 30_000);
    return 1;
  }
};

export const TOOLS = ["memtester", "stress-ng", "stressapptest", "fio", "smartctl", "nvme", "dmidecode", "lsblk", "ip"] as const;
/** Where a tool is found on the given PATH, or null. */
export const resolveTool = (name: string, path: string): string | null => { for (const d of path.split(":")) { const f = join(d, name); if (d !== "" && existsSync(f)) return f; } return null; };
