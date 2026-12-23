/** Release description for `device-ops upgrade` (spec 024): the shape GitHub's releases API returns, read defensively. No signatures: the integrity check is the sha256 digest GitHub publishes for each asset. */
import { createHash } from "node:crypto";
import { array, nullable, object, orElse, str } from "../core/decode.ts";
import { err, ok, type Result } from "../core/result.ts";

export interface Asset { readonly name: string; readonly url: string; readonly digest: string | null }
export interface Release { readonly version: string; readonly notes: string; readonly assets: readonly Asset[] }

const assetShape = object({ name: str, browser_download_url: str, digest: orElse(nullable(str), null) });
const shape = object({ tag_name: str, body: orElse(nullable(str), null), assets: array(assetShape) });

// @satisfies 024-FR-002
/** Reads a GitHub release (or the release.json of an offline release folder, same shape). Refuses a tag that is not vX.Y.Z and asset names that could escape a directory. */
export const decodeRelease = (text: string): Result<Release, string> => {
  let j: unknown; try { j = JSON.parse(text); } catch { return err("the release description is not JSON"); }
  const r = shape(j); if (r.tag === "err") return err(`the release description has the wrong shape: ${r.error.path}`);
  const m = /^v?(\d+\.\d+\.\d+)$/.exec(r.value.tag_name); if (m === null || m[1] === undefined) return err(`bad release tag "${r.value.tag_name}"`);
  const assets: Asset[] = [];
  for (const a of r.value.assets) { if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(a.name)) return err(`bad asset name "${a.name}"`); assets.push({ name: a.name, url: a.browser_download_url, digest: a.digest }); }
  return ok({ version: m[1], notes: (r.value.body ?? "").slice(0, 500), assets });
};

const parts = (v: string): readonly number[] => v.split(".").map((x) => Number(x));
export const compareVersions = (a: string, b: string): -1 | 0 | 1 => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d !== 0) return d < 0 ? -1 : 1; } return 0; };
// @satisfies 024-FR-004
/** Versions only go up: an equal or older release is never applied. */
export const isNewer = (candidate: string, current: string): boolean => compareVersions(candidate, current) > 0;

export const sha256Hex = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** The binary asset for this machine (linux-x64 for now). */
export const pickBinary = (r: Release): Asset | null => r.assets.find((a) => /^device-ops-.*linux-x64$/.test(a.name)) ?? null;

/** The expected sha256 of an asset: GitHub's `digest` ("sha256:<hex>") or a line of the release's SHA256SUMS text. null = nothing published, so nothing may be applied. */
export const expectedSha256 = (a: Asset, sums: string | null): string | null => {
  const d = /^sha256:([0-9a-f]{64})$/.exec(a.digest ?? ""); if (d?.[1] !== undefined) return d[1];
  if (sums !== null) for (const l of sums.split("\n")) { const m = /^([0-9a-f]{64})\s+\*?(\S+)$/.exec(l.trim()); if (m !== null && m[2] === a.name && m[1] !== undefined) return m[1]; }
  return null;
};

/** Where the release description lives for a source: a GitHub repo URL (the releases API), a folder (file:// or https://, release.json inside) or a direct .json URL. */
export const releaseDescriptionUrl = (source: string, version: string | null = null): string => {
  const g = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(source);
  if (g !== null) return `https://api.github.com/repos/${g[1]}/${g[2]}/releases/${version === null ? "latest" : `tags/v${version}`}`;
  return source.endsWith(".json") ? source : `${source.replace(/\/$/, "")}/release.json`;
};
/** An asset URL, resolved against the folder when the description gives a relative name (offline folders). */
export const assetUrl = (source: string, a: Asset): string => (a.url.includes("://") ? a.url : `${source.replace(/\/$/, "")}/${a.url}`);

// @satisfies 024-FR-012
/** The release.json an offline release folder carries (the GitHub shape, with the digest of the binary). */
export const buildReleaseJson = (bytes: Uint8Array, version: string, notes: string): string => {
  const name = `device-ops-${version}-linux-x64`;
  return `${JSON.stringify({ tag_name: `v${version}`, body: notes, assets: [{ name, browser_download_url: name, digest: `sha256:${sha256Hex(bytes)}` }] }, null, 2)}\n`;
};
