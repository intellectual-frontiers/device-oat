import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathsFor } from "../src/core/paths.ts";
import { buildManifest, compareVersions, decodeManifest, isNewer, NAMESPACE, reachableFrom, sha256Hex } from "../src/update/manifest.ts";
import { endProbation, rollbackIfProbation, selfUpdate, type UpdateEnv } from "../src/update/selfupdate.ts";
import { isOpsVerb, opsVerbs, sudoersText } from "../src/update/sudoers.ts";
import { opsCommand } from "../src/commands/ops.ts";

const dir = mkdtempSync(join(tmpdir(), "oat-su-"));
const key = join(dir, "rel"); spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key]);
const pub = readFileSync(`${key}.pub`, "utf8");
const other = join(dir, "evil"); spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", other]);

const sign = (file: string, k: string): string => { spawnSync("ssh-keygen", ["-Y", "sign", "-f", k, "-n", NAMESPACE, file]); return readFileSync(`${file}.sig`, "utf8"); };
const release = (version: string, body: string, signKey = key, hashOf = body, minVersion: string | null = null) => {
  const bytes = new TextEncoder().encode(body);
  const m = { ...buildManifest(new TextEncoder().encode(hashOf), version, minVersion, "notes"), };
  const mf = join(dir, `m-${version}-${signKey === key ? "ok" : "bad"}.json`); writeFileSync(mf, JSON.stringify(m)); const sig = sign(mf, signKey);
  return { manifest: new TextEncoder().encode(readFileSync(mf, "utf8")), sig: new TextEncoder().encode(sig), asset: bytes, name: m.asset };
};
const box = (current = "0.31.0") => {
  const root = mkdtempSync(join(tmpdir(), "oat-box-")); const paths = pathsFor(root);
  mkdirSync(join(paths.opt, "bin"), { recursive: true }); mkdirSync(paths.etc, { recursive: true }); mkdirSync(paths.var, { recursive: true });
  writeFileSync(join(paths.opt, "bin/device-oat"), `old-${current}`); chmodSync(join(paths.opt, "bin/device-oat"), 0o755);
  writeFileSync(join(paths.etc, "update.pub"), pub);
  return paths;
};
const envFor = (r: ReturnType<typeof release>, o: Partial<UpdateEnv> = {}): UpdateEnv => ({
  current: "0.31.0", now: () => Date.now(),
  fetchBytes: async (u) => (u.endsWith("manifest.json") ? r.manifest : u.endsWith("manifest.json.sig") ? r.sig : u.endsWith(r.name) ? r.asset : null),
  busy: () => null,
  selfCheck: async (b) => ({ ok: true, version: readFileSync(b, "utf8").startsWith("new-") ? readFileSync(b, "utf8").slice(4) : "0.31.0", detail: "" }),
  ...o,
});

test("manifest shape, versions and the minVersion rule", () => {
  expect(decodeManifest("not json").tag).toBe("err");
  expect(decodeManifest(JSON.stringify({ version: "1.2", sha256: "x", asset: "../x", minVersion: null, notes: "" })).tag).toBe("err");
  expect(compareVersions("0.32.0", "0.31.9")).toBe(1); expect(isNewer("0.31.0", "0.31.0")).toBe(false);
  const m = buildManifest(new Uint8Array([1]), "0.32.0", "0.30.0", "n");
  expect(reachableFrom(m, "0.31.0")).toBe(true); expect(reachableFrom(m, "0.29.0")).toBe(false);
});

test("no key = updates off", async () => {
  const p = box(); writeFileSync(join(p.etc, "update.pub"), "");
  const r = release("0.32.0", "new-0.32.0");
  expect((await selfUpdate(p, envFor(r), "now", "https://x")).tag).toBe("disabled");
});

test("a manifest signed by another key is refused and nothing changes", async () => {
  const p = box(); const r = release("0.32.0", "new-0.32.0", other);
  const res = await selfUpdate(p, envFor(r), "now", "https://x");
  expect(res.tag).toBe("refused"); expect(readFileSync(join(p.opt, "bin/device-oat"), "utf8")).toBe("old-0.31.0");
});

test("an asset that does not match the signed hash is refused", async () => {
  const p = box(); const r = release("0.32.0", "tampered-binary", key, "new-0.32.0");
  expect((await selfUpdate(p, envFor(r), "now", "https://x")).tag).toBe("refused");
  expect(readFileSync(join(p.opt, "bin/device-oat"), "utf8")).toBe("old-0.31.0");
});

test("same or older version is up to date; --check only reports", async () => {
  const p = box(); const r = release("0.31.0", "new-0.31.0");
  expect((await selfUpdate(p, envFor(r), "now", "https://x")).tag).toBe("up-to-date");
  const r2 = release("0.32.0", "new-0.32.0");
  expect((await selfUpdate(p, envFor(r2), "check", "https://x")).tag).toBe("available");
  const bad = release("0.32.0", "tampered", key, "new-0.32.0");   // signed hash is for other bytes: --check must notice
  expect((await selfUpdate(p, envFor(bad), "check", "https://x")).tag).toBe("refused");
  expect(readFileSync(join(p.opt, "bin/device-oat"), "utf8")).toBe("old-0.31.0");
});

test("auto waits 24 hours, a running test blocks, --now updates and keeps .prev", async () => {
  const p = box(); const r = release("0.32.0", "new-0.32.0"); let clock = Date.now();
  const e = envFor(r, { now: () => clock });
  expect((await selfUpdate(p, e, "auto", "https://x")).tag).toBe("waiting");
  clock += 25 * 3600_000;
  expect((await selfUpdate(p, { ...e, busy: () => "a test run is in progress" }, "auto", "https://x")).tag).toBe("busy");
  const res = await selfUpdate(p, e, "auto", "https://x");
  expect(res).toEqual({ tag: "updated", from: "0.31.0", to: "0.32.0" });
  expect(readFileSync(join(p.opt, "bin/device-oat"), "utf8")).toBe("new-0.32.0"); expect(readFileSync(join(p.opt, "bin/device-oat.prev"), "utf8")).toBe("old-0.31.0");
});

test("a binary that fails its self-check after the swap is rolled back", async () => {
  const p = box(); const r = release("0.32.0", "new-0.32.0"); let calls = 0;
  const res = await selfUpdate(p, envFor(r, { selfCheck: async (b) => (++calls === 1 ? { ok: true, version: "0.32.0", detail: "" } : { ok: false, version: "", detail: `broken ${b}` }) }), "now", "https://x");
  expect(res.tag).toBe("rolled-back"); expect(readFileSync(join(p.opt, "bin/device-oat"), "utf8")).toBe("old-0.31.0");
});

test("a binary that fails before the swap never replaces the old one; a wrong reported version is refused", async () => {
  const p = box(); const r = release("0.32.0", "new-0.32.0");
  expect((await selfUpdate(p, envFor(r, { selfCheck: async () => ({ ok: true, version: "0.99.0", detail: "" }) }), "now", "https://x")).tag).toBe("refused");
  expect(readFileSync(join(p.opt, "bin/device-oat"), "utf8")).toBe("old-0.31.0"); expect(existsSync(join(p.opt, "bin/device-oat.new"))).toBe(false);
});

test("probation: a failing scheduled run after an update restores the old binary; a good run ends probation", async () => {
  const p = box(); const r = release("0.32.0", "new-0.32.0");
  await selfUpdate(p, envFor(r), "now", "https://x");
  expect(rollbackIfProbation(p, Date.now())).toEqual({ from: "0.31.0", to: "0.32.0" });
  expect(readFileSync(join(p.opt, "bin/device-oat"), "utf8")).toBe("old-0.31.0");
  await selfUpdate(p, envFor(r), "now", "https://x"); endProbation(p);
  expect(rollbackIfProbation(p, Date.now())).toBeNull();
  await selfUpdate(p, envFor(release("0.33.0", "new-0.33.0"), { current: "0.32.0" }), "now", "https://x");
  expect(rollbackIfProbation(p, Date.now() + 80 * 3600_000)).toBeNull();   // probation is over after 72 hours
});

test("sudoers: only s-device-ops, exact commands, the look-only account never appears", () => {
  const t = sudoersText();
  expect(t).toContain("s-device-ops ALL=(root) NOPASSWD:"); expect(t).not.toContain("s-device-oat");
  for (const v of opsVerbs) expect(t).toContain(`/opt/device-oat/bin/device-oat ops ${v}`);
  expect(t).not.toMatch(/NOPASSWD:\s*ALL/);
});

test("ops refuses an unknown verb and the installer's forced command lists exactly the verbs", async () => {
  expect(isOpsVerb("self-update-now")).toBe(true); expect(isOpsVerb("bash")).toBe(false);
  const p = box();
  expect(await opsCommand(p, "rm -rf", async () => 0, async () => 0)).toBe(126);
  const installer = readFileSync(join(import.meta.dir, "../image/live/includes.chroot/usr/local/sbin/device-oat-installer"), "utf8");
  for (const v of opsVerbs) expect(installer).toContain(`"device-oat ops ${v}"`);   // the forced command lists each verb literally: an unlisted verb never reaches sudo
  expect(installer).toContain("sudo -n");
  expect(installer).not.toMatch(/"sudo device-oat/);   // the look-only forced command (oat-watch) has no sudo case
  expect(sha256Hex(new Uint8Array([]))).toHaveLength(64);
});
