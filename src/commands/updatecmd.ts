/** CLI side of spec 024: self-update (signed release or signed git tag), upgrade-packages, selfcheck. Everything it changes is mailed. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Paths } from "../core/paths.ts";
import { run } from "../core/exec.ts";
import { loadConfig } from "../core/config.ts";
import { openLedger } from "../ledger/ledger.ts";
import { VERSION } from "../version.ts";
import { DEFAULT_RELEASE_URL, readAdoption, removeAdoption, selfUpdate, writeAdoption, type UpdateEnv, type UpdateMode, type UpdateResult } from "../update/selfupdate.ts";
import { sha256Hex } from "../update/manifest.ts";
import { applyUpdates } from "./updates.ts";
import { sendNotice } from "./notice.ts";

/** Exit codes of the update and ops commands: 0 done or nothing to do, 1 failed or refused by a check, 75 "not now" (a test is running; try later), 77 refused by policy (not adopted), 126 unknown ops verb. */
export const EXIT_NOT_NOW = 75;
export const EXIT_NOT_ADOPTED = 77;

export const describeResult = (r: UpdateResult): string => {
  switch (r.tag) {
    case "disabled": return `updates are off: ${r.why}`;
    case "up-to-date": return `up to date (${r.version})`;
    case "available": return `release ${r.version} is available (sha256 ${r.sha256}): ${r.notes}`;
    case "waiting": return `release ${r.version} is known; it applies after the ${24} h delay (about ${r.hoursLeft} h left). \`device-oat self-update --now\` applies it at once`;
    case "busy": return `not now: ${r.why}`;
    case "refused": return `REFUSED: ${r.why}`;
    case "failed": return `FAILED: ${r.why}`;
    case "updated": return `updated ${r.from} -> ${r.to}`;
    case "rolled-back": return `ROLLED BACK ${r.to} to ${r.from}: ${r.why}`;
  }
};

export const lockBusy = (paths: Paths): string | null => {
  try {
    const [, pid] = readFileSync(join(paths.var, "test.lock"), "utf8").trim().split(" "); const n = Number(pid);
    if (n > 0 && readFileSync(`/proc/${n}/cmdline`, "utf8").includes("device-oat")) return `a test run is in progress (pid ${n})`;
  } catch { /* no lock, or the process is gone */ }
  return null;
};

const fetchBytes = async (url: string): Promise<Uint8Array | null> => {
  try {
    if (url.startsWith("file://")) return new Uint8Array(readFileSync(url.slice(7)));
    if (!url.startsWith("https://")) return null;
    const r = await fetch(url, { signal: AbortSignal.timeout(120_000) }); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  } catch { return null; }
};

export const selfCheck = async (binary: string): Promise<{ readonly ok: boolean; readonly version: string; readonly detail: string }> => {
  const r = await run(binary, ["selfcheck"], { timeoutMs: 60_000 });
  if (r.tag === "err") return { ok: false, version: "", detail: r.error.tag };
  const m = /^selfcheck ok (\d+\.\d+\.\d+)/m.exec(r.value.stdout);
  return { ok: r.value.code === 0 && m !== null, version: m?.[1] ?? "", detail: (r.value.stderr || r.value.stdout).trim().split("\n").at(-1) ?? "" };
};

export const binaryFingerprint = (paths: Paths): string => { try { return sha256Hex(new Uint8Array(readFileSync(join(paths.opt, "bin/device-oat")))); } catch { return "unknown"; } };
const realEnv = (paths: Paths): UpdateEnv => ({ current: VERSION, now: () => Date.now(), fetchBytes, busy: () => lockBusy(paths), selfCheck });
/** Where releases come from: the source pinned when the box was adopted (never changed by the network), else the stick's update.url, else the public project. */
const sourceFor = (paths: Paths): string => {
  const a = readAdoption(paths); if (a !== null) return a.source;
  try { const u = readFileSync(join(paths.etc, "update.url"), "utf8").trim(); return u !== "" ? u.replace(/\/$/, "") : DEFAULT_RELEASE_URL; } catch { return DEFAULT_RELEASE_URL; }
};

const report = async (paths: Paths, mode: UpdateMode, r: UpdateResult): Promise<number> => {
  const line = describeResult(r); console.log(line);
  if (r.tag === "available" && mode === "auto") {   // a box that is not adopted (or adopted as manual) says so once per release, with the hash to compare
    const seen = join(paths.var, "update", `announced-${r.version}`);
    if (!existsSync(seen)) { mkdirSync(join(paths.var, "update"), { recursive: true }); writeFileSync(seen, new Date().toISOString()); await sendNotice(paths, "UPDATE AVAILABLE", `${line}\n\nThis machine ${readAdoption(paths) === null ? "is not adopted, so it never updates itself" : "is adopted as manual"}. Compare the hash with the release page, then apply with: ssh s-device-ops@<address> "device-oat ops self-update-now". Or let it update by itself after a 24 h delay: device-oat ops adopt-auto.`); }
  }
  if (r.tag === "updated" || r.tag === "rolled-back" || r.tag === "refused") await sendNotice(paths, r.tag === "updated" ? "SELF-UPDATE DONE" : r.tag === "rolled-back" ? "SELF-UPDATE ROLLED BACK" : "SELF-UPDATE REFUSED", `${line}\n\nThe previous version is kept as /opt/device-oat/bin/device-oat.prev. Look with: device-oat status`);
  return r.tag === "busy" ? EXIT_NOT_NOW : r.tag === "refused" || r.tag === "failed" || r.tag === "rolled-back" ? 1 : 0;
};

// @satisfies 024-FR-001
export const selfUpdateCommand = async (paths: Paths, mode: UpdateMode): Promise<number> => report(paths, mode, await selfUpdate(paths, realEnv(paths), mode, sourceFor(paths), readAdoption(paths)));

// @satisfies 024-FR-007
/** The owner's decision for this box, taken through ops: adopt as manual or auto (pins the source on first use) or let go. */
export const adoptCommand = async (paths: Paths, what: "manual" | "auto" | "none"): Promise<number> => {
  if (what === "none") { removeAdoption(paths); console.log("this machine is no longer adopted: it only mails when a release is available"); return 0; }
  const prior = readAdoption(paths); const source = prior?.source ?? sourceFor(paths);
  writeAdoption(paths, what, source, Date.now());
  console.log(`adopted as ${what}; releases come only from ${source}${what === "auto" ? " (applied after a 24 h delay)" : " (applied when you run self-update-now)"}`);
  await sendNotice(paths, "ADOPTED", `This machine was adopted as ${what}. Updates come only from ${source}.`);
  return 0;
};

// @satisfies 024-FR-008
/** Package upgrade with the distribution's package manager (upgrade only, no removals), refused while a test runs; says whether a reboot is needed. */
export const upgradePackagesCommand = async (paths: Paths): Promise<number> => {
  const busy = lockBusy(paths); if (busy !== null) { console.log(`not now: ${busy}`); return EXIT_NOT_NOW; }
  const line = await applyUpdates(paths.var);
  const reboot = existsSync("/run/reboot-required") ? " A reboot is needed (the machine will NOT reboot by itself)." : "";
  console.log(`Package updates: ${line}.${reboot}`);
  await sendNotice(paths, "PACKAGE UPDATES", `Package updates: ${line}.${reboot}`);
  return line.startsWith("FAILED") ? 1 : 0;
};

// @satisfies 024-FR-005
/** What an update must prove before and after the swap: the config decodes, the ledger opens, the version is reported. */
export const selfcheckCommand = (paths: Paths): number => {
  try {
    loadConfig(paths.config);
    const d = mkdtempSync(join(tmpdir(), "oat-selfcheck-"));
    try { openLedger(join(d, "ledger.db")); } finally { rmSync(d, { recursive: true, force: true }); }
    // @satisfies 024-FR-011
    const sudoers = join(paths.etc, "../../etc/sudoers.d/device-oat"); const live = "/etc/sudoers.d/device-oat";
    for (const f of [sudoers, live]) { try { if (readFileSync(f, "utf8").includes("s-device-ops")) throw new Error("the sudoers file lets the look-only account s-device-ops use sudo"); } catch (e: unknown) { if (e instanceof Error && e.message.startsWith("the sudoers")) throw e; } }
    console.log(`selfcheck ok ${VERSION}`); return 0;
  } catch (e: unknown) { console.error(`selfcheck FAILED: ${e instanceof Error ? e.message : String(e)}`); return 1; }
};
