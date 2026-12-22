/** CLI side of spec 024: self-update (signed release or signed git tag), apt-upgrade, selfcheck. Everything it changes is mailed. */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Paths } from "../core/paths.ts";
import { run } from "../core/exec.ts";
import { loadConfig } from "../core/config.ts";
import { openLedger } from "../ledger/ledger.ts";
import { VERSION } from "../version.ts";
import { allowedSigners, SIGNER } from "../update/manifest.ts";
import { DEFAULT_RELEASE_URL, installBinary, selfUpdate, type UpdateEnv, type UpdateMode, type UpdateResult } from "../update/selfupdate.ts";
import { applyUpdates } from "./updates.ts";
import { sendNotice } from "./notice.ts";

export const describeResult = (r: UpdateResult): string => {
  switch (r.tag) {
    case "disabled": return `updates are off: ${r.why}`;
    case "up-to-date": return `up to date (${r.version})`;
    case "available": return `release ${r.version} is available: ${r.notes}`;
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

const realEnv = (paths: Paths): UpdateEnv => ({ current: VERSION, now: () => Date.now(), fetchBytes, busy: () => lockBusy(paths), selfCheck });
const releaseUrl = (paths: Paths): string => { try { const u = readFileSync(join(paths.etc, "update.url"), "utf8").trim(); return u !== "" ? u.replace(/\/$/, "") : DEFAULT_RELEASE_URL; } catch { return DEFAULT_RELEASE_URL; } };

const report = async (paths: Paths, mode: UpdateMode | "git", r: UpdateResult): Promise<number> => {
  const line = describeResult(r); console.log(line);
  const changed = r.tag === "updated" || r.tag === "rolled-back" || r.tag === "refused" || (r.tag === "failed" && mode !== "check");
  if (changed && r.tag !== "failed") await sendNotice(paths, r.tag === "updated" ? "SELF-UPDATE DONE" : r.tag === "rolled-back" ? "SELF-UPDATE ROLLED BACK" : "SELF-UPDATE REFUSED", `${line}\n\nThe previous version is kept as /opt/device-oat/bin/device-oat.prev. Look with: device-oat status`);
  return r.tag === "refused" || r.tag === "failed" || r.tag === "rolled-back" ? 1 : 0;
};

// @satisfies 024-FR-001
export const selfUpdateCommand = async (paths: Paths, mode: UpdateMode): Promise<number> => report(paths, mode, await selfUpdate(paths, realEnv(paths), mode, releaseUrl(paths)));

// @satisfies 024-FR-007
/** Builds a release from a git tag whose signature verifies against the pinned key (needs git and bun on the machine). */
export const selfUpdateFromGit = async (paths: Paths, tag: string, repo: string): Promise<number> => {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) return report(paths, "git", { tag: "refused", why: `"${tag}" is not a release tag like v0.32.0` });
  let pub: string; try { pub = readFileSync(join(paths.etc, "update.pub"), "utf8"); } catch { return report(paths, "git", { tag: "disabled", why: "no release key (update.pub): updates are off" }); }
  const d = mkdtempSync(join(tmpdir(), "oat-git-"));
  try {
    writeFileSync(join(d, "signers"), allowedSigners(pub));
    const need = ["git", "bun"]; for (const n of need) { if ((await run("env", ["which", n])).tag === "err") return report(paths, "git", { tag: "failed", why: `${n} is not installed here; use the signed release route (self-update) instead` }); }
    const src = join(d, "src");
    const c = await run("git", ["clone", "--quiet", "--depth", "1", "--branch", tag, repo, src], { timeoutMs: 180_000 });
    if (c.tag === "err" || c.value.code !== 0) return report(paths, "git", { tag: "failed", why: `could not clone ${repo} at ${tag}` });
    const v = await run("git", ["-C", src, "-c", "gpg.format=ssh", "-c", `gpg.ssh.allowedSignersFile=${join(d, "signers")}`, "verify-tag", tag], { timeoutMs: 30_000 });
    if (v.tag === "err" || v.value.code !== 0) return report(paths, "git", { tag: "refused", why: `the tag ${tag} is not signed by the pinned release key (${SIGNER}): nothing was changed` });
    for (const args of [["install", "--frozen-lockfile"], ["run", "build"]]) { const b = await run("env", ["-C", src, "bun", ...args], { timeoutMs: 900_000 }); if (b.tag === "err" || b.value.code !== 0) return report(paths, "git", { tag: "failed", why: `bun ${args.join(" ")} failed` }); }
    const out = join(src, "dist/device-oat"); if (!existsSync(out)) return report(paths, "git", { tag: "failed", why: "the build produced no dist/device-oat" });
    const env = realEnv(paths); const want = tag.slice(1);
    if (want === env.current) return report(paths, "git", { tag: "up-to-date", version: env.current });
    return report(paths, "git", await installBinary(paths, env, new Uint8Array(readFileSync(out)), want));
  } finally { rmSync(d, { recursive: true, force: true }); }
};

// @satisfies 024-FR-008
/** Debian package upgrade (upgrade only, no removals), refused while a test runs; says whether a reboot is needed. */
export const aptUpgradeCommand = async (paths: Paths): Promise<number> => {
  const busy = lockBusy(paths); if (busy !== null) { console.log(`not now: ${busy}`); return 1; }
  const line = await applyUpdates(paths.var);
  const reboot = existsSync("/run/reboot-required") ? " A reboot is needed (the machine will NOT reboot by itself)." : "";
  console.log(`Debian updates: ${line}.${reboot}`);
  await sendNotice(paths, "DEBIAN UPDATES", `Debian updates: ${line}.${reboot}`);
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
    for (const f of [sudoers, live]) { try { if (readFileSync(f, "utf8").includes("s-device-oat")) throw new Error("the sudoers file lets the look-only account s-device-oat use sudo"); } catch (e: unknown) { if (e instanceof Error && e.message.startsWith("the sudoers")) throw e; } }
    console.log(`selfcheck ok ${VERSION}`); return 0;
  } catch (e: unknown) { console.error(`selfcheck FAILED: ${e instanceof Error ? e.message : String(e)}`); return 1; }
};
