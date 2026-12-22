import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathsFor } from "../src/core/paths.ts";
import { assetUrl, buildReleaseJson, compareVersions, decodeRelease, expectedSha256, isNewer, pickBinary, releaseDescriptionUrl, sha256Hex } from "../src/update/manifest.ts";
import { endProbation, readAdoption, removeAdoption, rollbackIfProbation, selfUpdate, writeAdoption, type UpdateEnv } from "../src/update/selfupdate.ts";
import { isOpsVerb, opsVerbs, sudoersText } from "../src/update/sudoers.ts";
import { opsCommand } from "../src/commands/ops.ts";

const SRC = "https://github.com/intellectual-frontiers/device-oat";
const API = "https://api.github.com/repos/intellectual-frontiers/device-oat/releases/latest";
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** A GitHub-shaped release whose published digest is `digestOf` (the bytes that SHOULD be downloaded) while `served` is what is actually served. */
const release = (version: string, served: string, digestOf = served, withDigest = true) => {
  const name = `device-oat-${version}-linux-x64`;
  const json = JSON.stringify({ tag_name: `v${version}`, body: "notes", assets: [{ name, browser_download_url: `https://github.com/x/releases/download/v${version}/${name}`, digest: withDigest ? `sha256:${sha256Hex(enc(digestOf))}` : null }] });
  return { json: enc(json), asset: enc(served), name };
};
const box = (current = "0.35.0") => {
  const root = mkdtempSync(join(tmpdir(), "oat-box-")); const paths = pathsFor(root);
  mkdirSync(join(paths.opt, "bin"), { recursive: true }); mkdirSync(paths.etc, { recursive: true }); mkdirSync(paths.var, { recursive: true });
  writeFileSync(join(paths.opt, "bin/device-oat"), `old-${current}`); chmodSync(join(paths.opt, "bin/device-oat"), 0o755);
  return paths;
};
const envFor = (r: ReturnType<typeof release>, o: Partial<UpdateEnv> = {}): UpdateEnv => ({
  current: "0.35.0", now: () => Date.now(),
  fetchBytes: async (u) => (u === API ? r.json : u.endsWith(r.name) ? r.asset : null),
  busy: () => null,
  selfCheck: async (b) => ({ ok: true, version: readFileSync(b, "utf8").startsWith("new-") ? readFileSync(b, "utf8").slice(4) : "0.35.0", detail: "" }),
  ...o,
});

test("release description: shape, tags, asset names, digest sources, urls", () => {
  expect(decodeRelease("not json").tag).toBe("err");
  expect(decodeRelease(JSON.stringify({ tag_name: "latest", assets: [] })).tag).toBe("err");
  expect(decodeRelease(JSON.stringify({ tag_name: "v1.2.3", assets: [{ name: "../x", browser_download_url: "u" }] })).tag).toBe("err");
  const d = decodeRelease(release("0.36.0", "new-0.36.0").json.length > 0 ? new TextDecoder().decode(release("0.36.0", "new-0.36.0").json) : "");
  expect(d.tag).toBe("ok");
  if (d.tag !== "ok") return;
  const a = pickBinary(d.value); expect(a?.name).toBe("device-oat-0.36.0-linux-x64");
  expect(expectedSha256({ name: "x", url: "u", digest: null }, `${"a".repeat(64)}  x\n`)).toBe("a".repeat(64));
  expect(expectedSha256({ name: "x", url: "u", digest: null }, null)).toBeNull();
  expect(releaseDescriptionUrl(SRC)).toBe(API);
  expect(releaseDescriptionUrl("file:///var/device-oat/release")).toBe("file:///var/device-oat/release/release.json");
  expect(assetUrl("file:///r", { name: "n", url: "n", digest: null })).toBe("file:///r/n");
  expect(compareVersions("0.36.0", "0.35.9")).toBe(1); expect(isNewer("0.35.0", "0.35.0")).toBe(false);
  const off = buildReleaseJson(enc("bin"), "0.36.0", "n"); expect(decodeRelease(off).tag).toBe("ok");
});

test("a binary that does not match the published digest is refused; nothing changes", async () => {
  const p = box(); const r = release("0.36.0", "tampered", "new-0.36.0");
  expect((await selfUpdate(p, envFor(r), "now", SRC, null)).tag).toBe("refused");
  expect(readFileSync(join(p.opt, "bin/device-oat"), "utf8")).toBe("old-0.35.0");
});

test("a release with no published digest is refused", async () => {
  const p = box(); const r = release("0.36.0", "new-0.36.0", "new-0.36.0", false);
  expect((await selfUpdate(p, envFor(r), "now", SRC, null)).tag).toBe("refused");
});

test("no release yet, or the same version, is harmless; --check reports and verifies the hash", async () => {
  const p = box();
  expect((await selfUpdate(p, envFor(release("0.36.0", "x"), { fetchBytes: async () => null }), "now", SRC, null)).tag).toBe("failed");
  expect((await selfUpdate(p, envFor(release("0.35.0", "new-0.35.0")), "now", SRC, null)).tag).toBe("up-to-date");
  const ok = await selfUpdate(p, envFor(release("0.36.0", "new-0.36.0")), "check", SRC, null);
  expect(ok.tag).toBe("available"); if (ok.tag === "available") expect(ok.sha256).toBe(sha256Hex(enc("new-0.36.0")));
  expect((await selfUpdate(p, envFor(release("0.36.0", "tampered", "new-0.36.0")), "check", SRC, null)).tag).toBe("refused");
  expect(readFileSync(join(p.opt, "bin/device-oat"), "utf8")).toBe("old-0.35.0");
});

test("an unadopted or manual box never updates by itself; adopted auto waits 24 hours, then updates; --now always works", async () => {
  const p = box(); const r = release("0.36.0", "new-0.36.0"); let clock = Date.now(); const e = envFor(r, { now: () => clock });
  expect((await selfUpdate(p, e, "auto", SRC, null)).tag).toBe("available");
  expect((await selfUpdate(p, e, "auto", SRC, { mode: "manual", source: SRC, at: "" })).tag).toBe("available");
  const auto = { mode: "auto" as const, source: SRC, at: "" };
  expect((await selfUpdate(p, e, "auto", SRC, auto)).tag).toBe("waiting");
  clock += 25 * 3600_000;
  expect((await selfUpdate(p, { ...e, busy: () => "a test run is in progress" }, "auto", SRC, auto)).tag).toBe("busy");
  expect(await selfUpdate(p, e, "auto", SRC, auto)).toEqual({ tag: "updated", from: "0.35.0", to: "0.36.0" });
  expect(readFileSync(join(p.opt, "bin/device-oat"), "utf8")).toBe("new-0.36.0"); expect(readFileSync(join(p.opt, "bin/device-oat.prev"), "utf8")).toBe("old-0.35.0");
  const q = box(); expect((await selfUpdate(q, envFor(r), "now", SRC, null)).tag).toBe("updated");
});

test("adoption is stored and removable", () => {
  const p = box(); expect(readAdoption(p)).toBeNull();
  writeAdoption(p, "auto", SRC, 0); expect(readAdoption(p)).toMatchObject({ mode: "auto", source: SRC });
  removeAdoption(p); expect(readAdoption(p)).toBeNull();
});

test("a binary failing its self-check after the swap is rolled back; before the swap it never replaces the old one", async () => {
  const p = box(); const r = release("0.36.0", "new-0.36.0"); let calls = 0;
  const res = await selfUpdate(p, envFor(r, { selfCheck: async (b) => (++calls === 1 ? { ok: true, version: "0.36.0", detail: "" } : { ok: false, version: "", detail: `broken ${b}` }) }), "now", SRC, null);
  expect(res.tag).toBe("rolled-back"); expect(readFileSync(join(p.opt, "bin/device-oat"), "utf8")).toBe("old-0.35.0");
  const q = box();
  expect((await selfUpdate(q, envFor(r, { selfCheck: async () => ({ ok: true, version: "0.99.0", detail: "" }) }), "now", SRC, null)).tag).toBe("refused");
  expect(readFileSync(join(q.opt, "bin/device-oat"), "utf8")).toBe("old-0.35.0"); expect(existsSync(join(q.opt, "bin/device-oat.new"))).toBe(false);
});

test("probation: a failing scheduled run after an update restores the old binary; a good run ends it; it expires after 72 hours", async () => {
  const p = box(); const r = release("0.36.0", "new-0.36.0");
  await selfUpdate(p, envFor(r), "now", SRC, null);
  expect(rollbackIfProbation(p, Date.now())).toEqual({ from: "0.35.0", to: "0.36.0" });
  expect(readFileSync(join(p.opt, "bin/device-oat"), "utf8")).toBe("old-0.35.0");
  await selfUpdate(p, envFor(r), "now", SRC, null); endProbation(p);
  expect(rollbackIfProbation(p, Date.now())).toBeNull();
  await selfUpdate(p, envFor(release("0.37.0", "new-0.37.0"), { current: "0.36.0" }), "now", SRC, null);
  expect(rollbackIfProbation(p, Date.now() + 80 * 3600_000)).toBeNull();
});

test("sudoers: only s-device-ops, exact commands, the look-only account never appears", () => {
  const t = sudoersText();
  expect(t).toContain("s-device-ops ALL=(root) NOPASSWD:"); expect(t).not.toContain("s-device-oat");
  for (const v of opsVerbs) expect(t).toContain(`/opt/device-oat/bin/device-oat ops ${v}`);
  expect(t).not.toMatch(/NOPASSWD:\s*ALL/);
});

test("ops refuses an unknown verb and the installer's forced command lists exactly the verbs", async () => {
  expect(isOpsVerb("adopt-auto")).toBe(true); expect(isOpsVerb("bash")).toBe(false);
  expect(await opsCommand(box(), "rm -rf", async () => 0, async () => 0)).toBe(126);
  const installer = readFileSync(join(import.meta.dir, "../image/live/includes.chroot/usr/local/sbin/device-oat-installer"), "utf8");
  for (const v of opsVerbs) expect(installer).toContain(`"device-oat ops ${v}"`);
  expect(installer).toContain("sudo -n"); expect(installer).not.toMatch(/"sudo device-oat/);
});
