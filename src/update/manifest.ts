/** Signed release manifest for `device-oat self-update` (spec 024). Pure functions plus the ssh-keygen signature check. */
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../core/exec.ts";
import { err, ok, type Result } from "../core/result.ts";
import { object, str, nullable } from "../core/decode.ts";

export interface Manifest { readonly version: string; readonly sha256: string; readonly asset: string; readonly minVersion: string | null; readonly notes: string }
export const NAMESPACE = "device-oat-release";
export const SIGNER = "release@device-oat";

const shape = object({ version: str, sha256: str, asset: str, minVersion: nullable(str), notes: str });

// @satisfies 024-FR-002
/** A manifest is only trusted after its signature is checked; this only reads the shape, and refuses an unsafe asset name or a malformed hash/version. */
export const decodeManifest = (text: string): Result<Manifest, string> => {
  let j: unknown; try { j = JSON.parse(text); } catch { return err("the manifest is not JSON"); }
  const r = shape(j); if (r.tag === "err") return err(`the manifest has the wrong shape: ${r.error.path}`);
  const m = r.value;
  if (!/^\d+\.\d+\.\d+$/.test(m.version)) return err(`bad version "${m.version}"`);
  if (m.minVersion !== null && !/^\d+\.\d+\.\d+$/.test(m.minVersion)) return err(`bad minVersion "${m.minVersion}"`);
  if (!/^[0-9a-f]{64}$/.test(m.sha256)) return err("bad sha256");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(m.asset)) return err("bad asset name");
  return ok(m);
};

const parts = (v: string): readonly number[] => v.split(".").map((x) => Number(x));
export const compareVersions = (a: string, b: string): -1 | 0 | 1 => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d !== 0) return d < 0 ? -1 : 1; } return 0; };
// @satisfies 024-FR-004
/** Versions only go up: an equal or older release is never applied. */
export const isNewer = (candidate: string, current: string): boolean => compareVersions(candidate, current) > 0;
/** The update can be applied directly only when the box is at least `minVersion` (a release that needs an intermediate step says so). */
export const reachableFrom = (m: Manifest, current: string): boolean => m.minVersion === null || compareVersions(current, m.minVersion) >= 0;

export const sha256Hex = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** allowed_signers lines for the one release key (manifests: namespace device-oat-release; git tags: namespace git). `pub` is an OpenSSH public key line. */
export const allowedSigners = (pub: string): string => { const k = pub.trim().split(/\s+/).slice(0, 2).join(" "); return `${SIGNER} namespaces="${NAMESPACE},git" ${k}\n`; };

// @satisfies 024-FR-002
/** Verifies an ssh signature (ssh-keygen -Y verify) of `data` against the pinned public key. */
export const verifySignature = async (data: string, signature: string, pub: string): Promise<boolean> => {
  const d = mkdtempSync(join(tmpdir(), "oat-verify-"));
  try {
    writeFileSync(join(d, "signers"), allowedSigners(pub)); writeFileSync(join(d, "sig"), signature);
    const r = await run("ssh-keygen", ["-Y", "verify", "-f", join(d, "signers"), "-I", SIGNER, "-n", NAMESPACE, "-s", join(d, "sig")], { stdin: data, timeoutMs: 20_000 });
    return r.tag === "ok" && r.value.code === 0;
  } finally { rmSync(d, { recursive: true, force: true }); }
};

// @satisfies 024-FR-012
/** The manifest a release publishes: the asset name, its sha256 and the version; it is then signed with the release key (`bun tools/release.ts`). */
export const buildManifest = (bytes: Uint8Array, version: string, minVersion: string | null, notes: string): Manifest => ({ version, sha256: sha256Hex(bytes), asset: `device-oat-${version}-linux-x64`, minVersion, notes });
