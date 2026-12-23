/** Runs the install and ensure plans on this machine: needs root, changes nothing that is already right. */
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ensurePlan, installPlan, uninstallPlan, type Step } from "../install/deploy.ts";
import { PGDBP_VERSION_FILE, releaseUrl, tools, type Found, type Tool } from "../install/tools.ts";
import { OAT_BIN } from "../update/sudoers.ts";
import { ACCOUNT, HOME } from "../update/sudoers.ts";
import { decodeRelease, expectedSha256, sha256Hex } from "../update/manifest.ts";
import { VERSION } from "../version.ts";

const sh = (cmd: string, args: readonly string[]): number => spawnSync(cmd, [...args], { stdio: "inherit" }).status ?? 1;
const quiet = (cmd: string, args: readonly string[]): number => spawnSync(cmd, [...args], { stdio: "ignore" }).status ?? 1;
const have = (cmd: string): boolean => quiet("sh", ["-c", `command -v ${cmd}`]) === 0;

/** Install the packages with whichever manager this distribution has. */
const installPackages = (names: readonly string[]): number => {
  if (have("apt-get")) return sh("apt-get", ["install", "-y", ...names]);
  if (have("dnf")) return sh("dnf", ["install", "-y", ...names]);
  if (have("zypper")) return sh("zypper", ["--non-interactive", "install", ...names]);
  if (have("pacman")) return sh("pacman", ["-S", "--noconfirm", ...names]);
  console.error(`no known package manager: install these yourself: ${names.join(" ")}`); return 0;
};

const own = (path: string): number => sh("chown", ["-R", `${ACCOUNT}:${ACCOUNT}`, path]);

const download = async (url: string): Promise<Uint8Array | null> => {
  try { const r = await fetch(url, { redirect: "follow" }); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; } catch { return null; }
};

/** Download a third-party archive, accept it only with its pinned sha256, unpack it into its directory (replaced whole). */
const installTool = async (t: Tool): Promise<number> => {
  const bytes = await download(t.url);
  if (bytes === null) { console.error(`could not download ${t.name} from ${t.url}`); return 1; }
  if (sha256Hex(bytes) !== t.sha256) { console.error(`${t.name}: the download does not match its pinned sha256; nothing was installed`); return 1; }
  const tmp = mkdtempSync(join(tmpdir(), "device-oat-")); const file = join(tmp, "archive.tar.gz");
  try {
    writeFileSync(file, bytes); rmSync(t.dir, { recursive: true, force: true }); mkdirSync(t.dir, { recursive: true });
    if (sh("tar", ["xzf", file, "-C", t.dir, `--strip-components=${t.strip}`]) !== 0 || !existsSync(t.entry)) { console.error(`${t.name}: the archive does not hold ${t.entry}`); return 1; }
    chmodSync(t.entry, 0o755);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  return 0;
};

/** A program of this release (`device-pgdbp`, `device-oat`) is an asset of the GitHub release of this binary's version; GitHub's published digest is the check. */
const installAsset = async (asset: string, to: string, owner: "account" | "root"): Promise<number> => {
  const d = await download(releaseUrl());
  const rel = d === null ? null : decodeRelease(new TextDecoder().decode(d));
  const found = rel?.tag === "ok" ? rel.value.assets.find((x) => x.name === asset) : undefined;
  const want = found === undefined ? null : expectedSha256(found, null);
  if (found === undefined || want === null) { console.error(`release v${VERSION} publishes no ${asset} with a digest, so it was not installed`); return 1; }
  const bytes = await download(found.url);
  if (bytes === null || sha256Hex(bytes) !== want) { console.error(`${asset}: missing or not matching the published digest; nothing was installed`); return 1; }
  mkdirSync(dirname(to), { recursive: true }); writeFileSync(`${to}.new`, bytes, { mode: 0o755 }); renameSync(`${to}.new`, to);
  return owner === "account" ? own(to) : 0;
};

const run = async (s: Step, binary: string): Promise<number> => {
  switch (s.tag) {
    case "packages": return installPackages(s.names);
    case "account": return quiet("id", [s.name]) === 0 ? 0 : sh("useradd", ["-m", "-s", "/bin/bash", s.name]) === 0 ? (quiet("usermod", ["-aG", "systemd-journal", s.name]), quiet("usermod", ["-aG", "adm", s.name]), sh("usermod", ["-p", "*", s.name])) : 1;
    case "dir": mkdirSync(s.path, { recursive: true, mode: s.mode }); return s.owner === "account" ? own(s.path) : 0;
    case "binary": { mkdirSync(dirname(s.to), { recursive: true }); copyFileSync(binary, `${s.to}.new`); chmodSync(`${s.to}.new`, 0o755); renameSync(`${s.to}.new`, s.to); return sh("chown", [`${ACCOUNT}:${ACCOUNT}`, s.to]); }
    case "sudoers": { writeFileSync(`${s.path}.new`, s.text, { mode: 0o440 }); if (sh("visudo", ["-cf", `${s.path}.new`]) !== 0) { rmSync(`${s.path}.new`); return 1; } renameSync(`${s.path}.new`, s.path); return 0; }
    case "tool": return installTool(s.tool);
    case "asset": return installAsset(s.asset, s.to, s.owner);
    case "file": { if (s.keep && existsSync(s.path)) return 0; mkdirSync(dirname(s.path), { recursive: true }); writeFileSync(s.path, s.text, { mode: s.mode }); return s.owner === "account" ? own(s.path) : 0; }
    case "linger": return sh("loginctl", ["enable-linger", s.name]);
    case "unit": { mkdirSync(dirname(s.path), { recursive: true }); writeFileSync(s.path, s.text); own(s.path); return s.enable ? sh("systemctl", [`--machine=${ACCOUNT}@.host`, "--user", "enable", "--now", s.path.split("/").at(-1) ?? ""]) : 0; }
  }
};

/** Where each program is already on this machine, or null. */
export const discover = (): Found => Object.fromEntries(tools().map((t) => [t.name, t.candidates.find((c) => existsSync(c)) ?? (have(t.name === "osquery" ? "osqueryd" : t.name) ? spawnSync("sh", ["-c", `command -v ${t.name === "osquery" ? "osqueryd" : t.name}`], { encoding: "utf8" }).stdout.trim() : null) ?? null]));

const installedVersion = (file: string): string | null => { try { return readFileSync(file, "utf8").trim(); } catch { return null; } };
const oatVersion = (): string | null => { if (!existsSync(OAT_BIN)) return null; const r = spawnSync(OAT_BIN, ["version"], { encoding: "utf8" }); const m = /(\d+\.\d+\.\d+)/.exec(r.stdout); return m?.[1] ?? null; };

const runAll = async (steps: readonly Step[], binary: string): Promise<number> => {
  for (const s of steps) { const code = await run(s, binary); if (code !== 0) { console.error(`stopped at step "${s.tag}"`); return code; } }
  return 0;
};

/** Discover what is on the machine, install what is missing, bring device-query and device-oat to this release, and write the units for the paths in use. */
export const ensureCommand = async (binary: string): Promise<number> => {
  if (process.getuid?.() !== 0) { console.error("run as root: sudo device-ops ensure"); return 1; }
  const found = discover();
  const { steps, used } = ensurePlan(found, VERSION, installedVersion(PGDBP_VERSION_FILE), oatVersion(), randomBytes(24).toString("hex"));
  for (const [name, path] of Object.entries(used)) console.log(`${name}: ${found[name] !== null && found[name] !== undefined ? `using ${path}` : `not found, installing to ${path}`}`);
  const code = await runAll(steps, binary);
  if (code === 0) sh("systemctl", [`--machine=${ACCOUNT}@.host`, "--user", "daemon-reload"]);
  return code;
};

export const installCommand = async (binary: string): Promise<number> => {
  if (process.getuid?.() !== 0) { console.error("run as root: sudo ./device-ops install"); return 1; }
  const sha = createHash("sha256").update(readFileSync(binary)).digest("hex");
  const code = await runAll(installPlan(sha), binary);
  if (code !== 0) return code;
  console.log(`installed to ${HOME}/.local/bin/device-ops as account ${ACCOUNT}; sudo rule pinned to sha256 ${sha.slice(0, 12)}…`);
  return ensureCommand(binary);
};

export const uninstallCommand = (): number => {
  if (process.getuid?.() !== 0) { console.error("run as root: sudo device-ops uninstall"); return 1; }
  console.log(`removing: ${uninstallPlan().join(", ")}`);
  quiet("loginctl", ["disable-linger", ACCOUNT]); quiet("pkill", ["-u", ACCOUNT]);
  rmSync("/etc/sudoers.d/device-ops", { force: true });
  return sh("userdel", ["-r", ACCOUNT]);
};
