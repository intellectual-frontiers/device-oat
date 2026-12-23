/** Runs the install plan on this machine: needs root, changes nothing that is already right. */
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dirname } from "node:path";
import { installPlan, uninstallPlan, type Step } from "../install/deploy.ts";
import { ACCOUNT, HOME } from "../update/sudoers.ts";
import { pgdbpAsset, type Tool } from "../install/tools.ts";
import { decodeRelease, expectedSha256, sha256Hex } from "../update/manifest.ts";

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
    if (sh("tar", ["xzf", file, "-C", t.dir]) !== 0 || !existsSync(join(t.dir, t.entry))) { console.error(`${t.name}: the archive does not hold ${t.entry}`); return 1; }
    chmodSync(join(t.dir, t.entry), 0o755);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  return own(t.dir);
};

/** `device-pgdbp` is an asset of the release of this very version; GitHub's published digest is the check. */
const installPgdbp = async (to: string): Promise<number> => {
  const a = pgdbpAsset();
  const d = await download(a.releaseUrl);
  const rel = d === null ? null : decodeRelease(new TextDecoder().decode(d));
  const asset = rel?.tag === "ok" ? rel.value.assets.find((x) => x.name === a.name) : undefined;
  const want = asset === undefined ? null : expectedSha256(asset, null);
  if (asset === undefined || want === null) { console.error(`release v${rel?.tag === "ok" ? rel.value.version : "?"} publishes no ${a.name} with a digest; device-query was not installed`); return 1; }
  const bytes = await download(asset.url);
  if (bytes === null || sha256Hex(bytes) !== want) { console.error(`${a.name}: missing or not matching the published digest; nothing was installed`); return 1; }
  mkdirSync(dirname(to), { recursive: true }); writeFileSync(`${to}.new`, bytes, { mode: 0o755 }); renameSync(`${to}.new`, to);
  return own(to);
};

const run = async (s: Step, binary: string): Promise<number> => {
  switch (s.tag) {
    case "packages": return installPackages(s.names);
    case "account": return quiet("id", [s.name]) === 0 ? 0 : sh("useradd", ["-m", "-s", "/bin/bash", s.name]) === 0 ? (quiet("usermod", ["-aG", "systemd-journal", s.name]), quiet("usermod", ["-aG", "adm", s.name]), sh("usermod", ["-p", "*", s.name])) : 1;
    case "dir": mkdirSync(s.path, { recursive: true, mode: s.mode }); return sh("chown", ["-R", `${ACCOUNT}:${ACCOUNT}`, s.path]);
    case "binary": { mkdirSync(dirname(s.to), { recursive: true }); copyFileSync(binary, `${s.to}.new`); chmodSync(`${s.to}.new`, 0o755); renameSync(`${s.to}.new`, s.to); return sh("chown", [`${ACCOUNT}:${ACCOUNT}`, s.to]); }
    case "sudoers": { writeFileSync(`${s.path}.new`, s.text, { mode: 0o440 }); if (sh("visudo", ["-cf", `${s.path}.new`]) !== 0) { rmSync(`${s.path}.new`); return 1; } renameSync(`${s.path}.new`, s.path); return 0; }
    case "tool": return installTool(s.tool);
    case "pgdbp": return installPgdbp(s.to);
    case "file": { if (s.keep && existsSync(s.path)) return 0; mkdirSync(dirname(s.path), { recursive: true }); writeFileSync(s.path, s.text, { mode: s.mode }); return own(s.path); }
    case "linger": return sh("loginctl", ["enable-linger", s.name]);
    case "unit": { mkdirSync(dirname(s.path), { recursive: true }); writeFileSync(s.path, s.text); own(s.path); return s.enable ? sh("systemctl", [`--machine=${ACCOUNT}@.host`, "--user", "enable", "--now", s.path.split("/").at(-1) ?? ""]) : 0; }
  }
};

export const installCommand = async (binary: string): Promise<number> => {
  if (process.getuid?.() !== 0) { console.error("run as root: sudo ./device-oat install"); return 1; }
  const sha = createHash("sha256").update(readFileSync(binary)).digest("hex");
  for (const s of installPlan(sha, randomBytes(24).toString("hex"))) { const code = await run(s, binary); if (code !== 0) { console.error(`install stopped at step "${s.tag}"`); return code; } }
  console.log(`installed to ${HOME}/.local/bin/device-oat as account ${ACCOUNT}; sudo rule pinned to sha256 ${sha.slice(0, 12)}…`);
  return 0;
};

export const uninstallCommand = (): number => {
  if (process.getuid?.() !== 0) { console.error("run as root: sudo device-oat uninstall"); return 1; }
  console.log(`removing: ${uninstallPlan().join(", ")}`);
  quiet("loginctl", ["disable-linger", ACCOUNT]); quiet("pkill", ["-u", ACCOUNT]);
  rmSync("/etc/sudoers.d/device-oat", { force: true });
  return sh("userdel", ["-r", ACCOUNT]);
};
