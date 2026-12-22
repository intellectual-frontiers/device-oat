/** `device-oat self-update` (spec 024): a signed release replaces the binary, is checked, and is rolled back when it misbehaves. IO is injected so every branch is testable. */
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { object, str } from "../core/decode.ts";
import { type Paths } from "../core/paths.ts";
import { assetUrl, compareVersions, decodeRelease, expectedSha256, isNewer, pickBinary, releaseDescriptionUrl, sha256Hex } from "./manifest.ts";

export const DEFAULT_RELEASE_URL = "https://github.com/intellectual-frontiers/device-oat/releases/latest/download";
export const DELAY_HOURS = 24;
export const PROBATION_HOURS = 72;

export type UpdateMode = "check" | "now" | "auto";
export type UpdateResult =
  | { readonly tag: "disabled"; readonly why: string }
  | { readonly tag: "up-to-date"; readonly version: string }
  | { readonly tag: "available"; readonly version: string; readonly notes: string; readonly sha256: string }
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

const files = (p: Paths) => ({ bin: join(p.opt, "bin/device-oat"), nw: join(p.opt, "bin/device-oat.new"), prev: join(p.opt, "bin/device-oat.prev"), adopted: join(p.var, "adopted.json"), dir: join(p.var, "update"), probation: join(p.var, "update/probation.json") });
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

export interface Adoption { readonly mode: "manual" | "auto"; readonly source: string; readonly at: string }
const adoptionShape = object({ mode: str, source: str, at: str });
// @satisfies 024-FR-007
/** The owner's decision for this box: absent = not adopted. */
export const readAdoption = (paths: Paths): Adoption | null => {
  try { const d = adoptionShape(JSON.parse(readFileSync(files(paths).adopted, "utf8"))); if (d.tag === "err" || (d.value.mode !== "manual" && d.value.mode !== "auto")) return null; return { mode: d.value.mode, source: d.value.source, at: d.value.at }; } catch { return null; }
};
export const writeAdoption = (paths: Paths, mode: "manual" | "auto", source: string, now: number): void => { mkdirSync(files(paths).dir, { recursive: true }); writeFileSync(files(paths).adopted, JSON.stringify({ mode, source, at: new Date(now).toISOString() })); };
export const removeAdoption = (paths: Paths): void => { rmSync(files(paths).adopted, { force: true }); };

// @satisfies 024-FR-001 024-FR-003
/** The whole pull path: description, version, digest, delay, busy, download, hash, install. `adopted` decides what `auto` may do: a box that is not adopted, or adopted as manual, only reports. */
export const selfUpdate = async (paths: Paths, env: UpdateEnv, mode: UpdateMode, source: string, adopted: Adoption | null): Promise<UpdateResult> => {
  const f = files(paths);
  const dBytes = await env.fetchBytes(releaseDescriptionUrl(source));
  if (dBytes === null) return { tag: "failed", why: `could not read the release description from ${source} (no release published yet, or no network)` };
  const dr = decodeRelease(text(dBytes)); if (dr.tag === "err") return { tag: "refused", why: dr.error };
  const rel = dr.value;
  if (!isNewer(rel.version, env.current)) return { tag: "up-to-date", version: env.current };
  const asset = pickBinary(rel); if (asset === null) return { tag: "refused", why: `release ${rel.version} has no linux-x64 binary` };
  const sums = asset.digest === null ? rel.assets.find((a) => a.name === "SHA256SUMS") : undefined;
  const sumsText = sums !== undefined ? (await env.fetchBytes(assetUrl(source, sums))) : null;
  const want = expectedSha256(asset, sumsText === null || sumsText === undefined ? null : text(sumsText));
  if (want === null) return { tag: "refused", why: `release ${rel.version} publishes no sha256 digest for ${asset.name}: nothing can be checked, so nothing was changed` };
  const bytes = await env.fetchBytes(assetUrl(source, asset));
  if (bytes === null) return { tag: "failed", why: `could not download ${asset.name}` };
  if (sha256Hex(bytes) !== want) return { tag: "refused", why: `the downloaded ${asset.name} does not match the digest published for it: nothing was changed` };
  const gated = mode === "auto" && (adopted === null || adopted.mode !== "auto");
  if (mode === "check" || gated) return { tag: "available", version: rel.version, notes: rel.notes, sha256: want };
  if (mode === "auto") {
    mkdirSync(f.dir, { recursive: true });
    const seen = join(f.dir, `seen-${rel.version}`);
    if (!existsSync(seen)) writeFileSync(seen, String(env.now()));
    const hours = (env.now() - Number(readFileSync(seen, "utf8"))) / 3600_000;
    if (hours < DELAY_HOURS) return { tag: "waiting", version: rel.version, hoursLeft: Math.ceil(DELAY_HOURS - hours) };
  }
  const why = env.busy(); if (why !== null) return { tag: "busy", why };
  return installBinary(paths, env, bytes, rel.version);
};

export { compareVersions };
