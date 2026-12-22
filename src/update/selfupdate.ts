/** `device-oat self-update` (spec 024): a signed release replaces the binary, is checked, and is rolled back when it misbehaves. IO is injected so every branch is testable. */
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { object, str } from "../core/decode.ts";
import { type Paths } from "../core/paths.ts";
import { compareVersions, decodeManifest, isNewer, reachableFrom, sha256Hex, verifySignature, type Manifest } from "./manifest.ts";

export const DEFAULT_RELEASE_URL = "https://github.com/intellectual-frontiers/device-oat/releases/latest/download";
export const DELAY_HOURS = 24;
export const PROBATION_HOURS = 72;

export type UpdateMode = "check" | "now" | "auto";
export type UpdateResult =
  | { readonly tag: "disabled"; readonly why: string }
  | { readonly tag: "up-to-date"; readonly version: string }
  | { readonly tag: "available"; readonly version: string; readonly notes: string }
  | { readonly tag: "waiting"; readonly version: string; readonly hoursLeft: number }
  | { readonly tag: "busy"; readonly why: string }
  | { readonly tag: "refused"; readonly why: string }
  | { readonly tag: "failed"; readonly why: string }
  | { readonly tag: "updated"; readonly from: string; readonly to: string }
  | { readonly tag: "rolled-back"; readonly from: string; readonly to: string; readonly why: string };

export interface UpdateEnv {
  readonly current: string;
  readonly now: () => number;
  readonly fetchBytes: (url: string) => Promise<Uint8Array | null>;
  readonly busy: () => string | null;                                     // why an update must wait (a test or install is running), or null
  readonly selfCheck: (binary: string) => Promise<{ readonly ok: boolean; readonly version: string; readonly detail: string }>;
}

const files = (p: Paths) => ({ bin: join(p.opt, "bin/device-oat"), nw: join(p.opt, "bin/device-oat.new"), prev: join(p.opt, "bin/device-oat.prev"), key: join(p.etc, "update.pub"), dir: join(p.var, "update"), probation: join(p.var, "update/probation.json") });
const probationShape = object({ from: str, to: str, at: str });
const text = (b: Uint8Array): string => new TextDecoder().decode(b);

// @satisfies 024-FR-005
/** Puts `bytes` in place of the running binary: written beside it, self-checked, swapped, checked again; the old one is kept as .prev and a failed check restores it. */
export const installBinary = async (paths: Paths, env: UpdateEnv, bytes: Uint8Array, expectVersion: string): Promise<UpdateResult> => {
  const f = files(paths); mkdirSync(f.dir, { recursive: true });
  writeFileSync(f.nw, bytes); chmodSync(f.nw, 0o755);
  const pre = await env.selfCheck(f.nw);
  if (!pre.ok || pre.version !== expectVersion) { rmSync(f.nw, { force: true }); return { tag: "refused", why: `the new binary failed its self-check before the swap (${pre.ok ? `it says it is ${pre.version}, expected ${expectVersion}` : pre.detail})` }; }
  if (existsSync(f.bin)) copyFileSync(f.bin, f.prev);
  renameSync(f.nw, f.bin);
  writeFileSync(f.probation, JSON.stringify({ from: env.current, to: expectVersion, at: new Date(env.now()).toISOString() }));
  const post = await env.selfCheck(f.bin);
  if (!post.ok) { const why = `self-check after the swap failed: ${post.detail}`; rollback(paths); return { tag: "rolled-back", from: env.current, to: expectVersion, why }; }
  return { tag: "updated", from: env.current, to: expectVersion };
};

// @satisfies 024-FR-005
/** Restores the previous binary (atomic rename) and ends probation. True when a previous binary existed. */
export const rollback = (paths: Paths): boolean => {
  const f = files(paths);
  rmSync(f.probation, { force: true }); rmSync(f.nw, { force: true });
  if (!existsSync(f.prev)) return false;
  copyFileSync(f.prev, f.nw); chmodSync(f.nw, 0o755); renameSync(f.nw, f.bin); return true;
};

// @satisfies 024-FR-006
/** During the days after an update, a scheduled run that fails rolls the update back. Returns the versions when it did. */
export const rollbackIfProbation = (paths: Paths, nowMs: number): { readonly from: string; readonly to: string } | null => {
  const f = files(paths);
  try {
    const d = probationShape(JSON.parse(readFileSync(f.probation, "utf8"))); if (d.tag === "err") return null;
    const p = d.value;
    if (nowMs - Date.parse(p.at) > PROBATION_HOURS * 3600_000) { rmSync(f.probation, { force: true }); return null; }
    return rollback(paths) ? { from: p.from, to: p.to } : null;
  } catch { return null; }
};
export const endProbation = (paths: Paths): void => { try { rmSync(files(paths).probation, { force: true }); } catch { /* none */ } };

// @satisfies 024-FR-001 024-FR-003
/** The whole signed-release path: key, manifest, signature, version, delay, hash, install. */
export const selfUpdate = async (paths: Paths, env: UpdateEnv, mode: UpdateMode, baseUrl: string): Promise<UpdateResult> => {
  const f = files(paths);
  let pub: string; try { pub = readFileSync(f.key, "utf8"); } catch { return { tag: "disabled", why: "no release key (update.pub) on this machine: updates are off" }; }
  if (pub.trim() === "") return { tag: "disabled", why: "update.pub is empty" };
  const mBytes = await env.fetchBytes(`${baseUrl}/manifest.json`); const sBytes = await env.fetchBytes(`${baseUrl}/manifest.json.sig`);
  if (mBytes === null || sBytes === null) return { tag: "failed", why: `could not fetch the release manifest from ${baseUrl}` };
  if (!(await verifySignature(text(mBytes), text(sBytes), pub))) return { tag: "refused", why: "the manifest signature does not match the pinned release key: nothing was changed" };
  const dm = decodeManifest(text(mBytes)); if (dm.tag === "err") return { tag: "refused", why: dm.error };
  const m: Manifest = dm.value;
  if (!isNewer(m.version, env.current)) return { tag: "up-to-date", version: env.current };
  if (!reachableFrom(m, env.current)) return { tag: "refused", why: `release ${m.version} needs this machine to be at least ${m.minVersion} first (it is ${env.current}); update to an intermediate release or write a new stick` };
  if (mode === "check") {   // a dry run that goes as far as the hash: a tampered asset is reported now, not only when applying
    const a = await env.fetchBytes(`${baseUrl}/${m.asset}`);
    if (a === null) return { tag: "failed", why: `release ${m.version} is announced but ${m.asset} cannot be downloaded` };
    if (sha256Hex(a) !== m.sha256) return { tag: "refused", why: `the downloaded ${m.asset} does not match the signed hash: nothing was changed` };
    return { tag: "available", version: m.version, notes: m.notes };
  }
  if (mode === "auto") {
    mkdirSync(f.dir, { recursive: true });
    const seen = join(f.dir, `seen-${m.version}`);
    if (!existsSync(seen)) writeFileSync(seen, String(env.now()));
    const hours = (env.now() - Number(readFileSync(seen, "utf8"))) / 3600_000;
    if (hours < DELAY_HOURS) return { tag: "waiting", version: m.version, hoursLeft: Math.ceil(DELAY_HOURS - hours) };
  }
  const why = env.busy(); if (why !== null) return { tag: "busy", why };
  const asset = await env.fetchBytes(`${baseUrl}/${m.asset}`);
  if (asset === null) return { tag: "failed", why: `could not download ${m.asset}` };
  if (sha256Hex(asset) !== m.sha256) return { tag: "refused", why: `the downloaded ${m.asset} does not match the signed hash: nothing was changed` };
  return installBinary(paths, env, asset, m.version);
};

export { compareVersions };
