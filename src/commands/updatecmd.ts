/** CLI side of spec 024: upgrade (the latest release, or the one asked for), upgrade-packages, selfcheck. Everything it changes is mailed. */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Paths } from "../core/paths.ts";
import { run } from "../core/exec.ts";
import { loadConfig } from "../core/config.ts";
import { openLedger } from "../ledger/ledger.ts";
import { VERSION } from "../version.ts";
import { DEFAULT_SOURCE, selfUpdate, type UpdateEnv, type UpdateMode, type UpdateResult } from "../update/selfupdate.ts";
import { spawnSync } from "node:child_process";
import { BIN } from "../update/sudoers.ts";
import { repinSudoers } from "./install.ts";
import { sha256Hex } from "../update/manifest.ts";
import { applyUpdates } from "./updates.ts";
import { sendNotice } from "./notice.ts";

/** Exit codes of the update and ops commands: 0 done or nothing to do, 1 failed or refused by a check, 75 "not now" (a test is running; try later), 126 unknown ops verb. */
export const EXIT_NOT_NOW = 75;

export const describeResult = (r: UpdateResult): string => {
  switch (r.tag) {
    case "up-to-date": return `up to date (${r.version})`;
    case "available": return `release ${r.version} is available (sha256 ${r.sha256}): ${r.notes}`;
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
    if (n > 0 && readFileSync(`/proc/${n}/cmdline`, "utf8").includes("device-ops")) return `a test run is in progress (pid ${n})`;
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

export const binaryFingerprint = (paths: Paths): string => { try { return sha256Hex(new Uint8Array(readFileSync(join(paths.opt, "bin/device-ops")))); } catch { return "unknown"; } };
const realEnv = (paths: Paths): UpdateEnv => ({ current: VERSION, now: () => Date.now(), fetchBytes, busy: () => lockBusy(paths), selfCheck });
const report = async (paths: Paths, r: UpdateResult): Promise<number> => {
  const line = describeResult(r); console.log(line);
  try { const f = join(paths.var, "upgrade.pending"); if (r.tag === "available") writeFileSync(f, `${r.version}\n`, { mode: 0o644 }); else if (r.tag === "up-to-date" || r.tag === "updated") rmSync(f, { force: true }); } catch { /* status just shows no pending upgrade */ }   // read by `status --json` (spec 032 FR-010)
  if (r.tag === "updated" || r.tag === "rolled-back" || r.tag === "refused") await sendNotice(paths, r.tag === "updated" ? "UPGRADE DONE" : r.tag === "rolled-back" ? "UPGRADE ROLLED BACK" : "UPGRADE REFUSED", `${line}\n\nThe previous version is kept as ${BIN}.prev. Look with: device-ops oat status`);
  return r.tag === "busy" ? EXIT_NOT_NOW : r.tag === "refused" || r.tag === "failed" || r.tag === "rolled-back" ? 1 : 0;
};

// @satisfies 024-FR-001
/** `device-ops upgrade [--check] [--version X]`: replaces this binary with the latest release (or X), then re-pins the sudo rule to it and runs `ensure` with it so device-ops and device-query follow. */
export const upgradeCommand = async (paths: Paths, mode: UpdateMode, version: string | null, source: string = DEFAULT_SOURCE): Promise<number> => {
  const r = await selfUpdate(paths, realEnv(paths), mode, source, version);
  const code = await report(paths, r);
  if (r.tag !== "updated") return code;
  const sha = sha256Hex(new Uint8Array(readFileSync(BIN)));
  if (repinSudoers(sha) !== 0) { console.error("the new binary is in place but the sudo rule could not be re-pinned to it"); return 1; }
  return spawnSync(BIN, ["ensure"], { stdio: "inherit" }).status ?? 1;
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
    console.log(`selfcheck ok ${VERSION}`); return 0;
  } catch (e: unknown) { console.error(`selfcheck FAILED: ${e instanceof Error ? e.message : String(e)}`); return 1; }
};
