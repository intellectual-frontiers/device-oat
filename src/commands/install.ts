/** Runs the install and ensure plans on this machine: needs root, changes nothing that is already right. */
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync, readFileSync, symlinkSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { PGDBP_ENV, SUDOERS_PATH, ensureConfigSteps, ensureInstallSteps, installPlan, uninstallPlan, type Step } from "../install/deploy.ts";
import { writeMachineFacts } from "../compliance/extra.ts";
import { ensureTlsCert } from "../install/tls.ts";
import { PGDBP_VERSION_FILE, latestUrl, releaseUrl, tools, type Found, type Tool } from "../install/tools.ts";
import { ACCOUNT, GROUP, BIN, HOME, ROOT_BIN, UPGRADE_SUDOERS_PATH, isLoginName, sudoersText, upgradeRuleText } from "../update/sudoers.ts";
import { forensicsMain } from "../forensics/main.ts";
import { ACCOUNT_FILE, account, accountText, checkAccount, type Account } from "../core/account.ts";
import { compareVersions, decodeRelease, expectedSha256, sha256Hex } from "../update/manifest.ts";
import { VERSION } from "../version.ts";

const sh = (cmd: string, args: readonly string[]): number => spawnSync(cmd, [...args], { stdio: "inherit" }).status ?? 1;
const quiet = (cmd: string, args: readonly string[]): number => spawnSync(cmd, [...args], { stdio: "ignore" }).status ?? 1;
const have = (cmd: string): boolean => quiet("sh", ["-c", `command -v ${cmd}`]) === 0;

/** Install the packages with whichever manager this distribution has. */
/** The few packages whose name differs between distribution families (the Debian name is the key). */
const FAMILY_NAMES: Readonly<Record<string, { readonly rpm?: string; readonly zypper?: string; readonly pacman?: string }>> = { "lm-sensors": { rpm: "lm_sensors", zypper: "sensors", pacman: "lm_sensors" } };
const named = (names: readonly string[], family: "rpm" | "zypper" | "pacman"): readonly string[] => names.map((n) => FAMILY_NAMES[n]?.[family] ?? n);

const installPackages = (names: readonly string[]): number => {
  if (have("apt-get")) { sh("apt-get", ["update"]); return sh("apt-get", ["install", "-y", "dbus-user-session", ...names]); }   // dbus-user-session gives the account its user manager a bus on Debian-family systems
  if (have("dnf")) return sh("dnf", ["install", "-y", ...named(names, "rpm")]);
  if (have("zypper")) return sh("zypper", ["--non-interactive", "install", ...named(names, "zypper")]);
  if (have("pacman")) return sh("pacman", ["-S", "--noconfirm", ...named(names, "pacman")]);
  console.error(`no known package manager: install these yourself: ${names.join(" ")}`); return 0;
};

/** Creates `path` and every missing folder above it that lies in the account's home, each owned by the account (a folder made by root there would hide everything below it from the account's own service manager). */
const mkdirOwned = (path: string): void => {
  const missing: string[] = [];
  for (let p = path; p.startsWith(`${HOME}/`) && !existsSync(p); p = dirname(p)) missing.unshift(p);
  mkdirSync(path, { recursive: true });
  for (const p of missing) sh("chown", [`${ACCOUNT}:${GROUP}`, p]);
};
/** `systemctl --user` of the account's service manager, run as the account with its runtime directory: the account's manager is reached through its own socket, not through the machine bridge, which SELinux and other policies may refuse. */
export const userSystemctl = (args: readonly string[]): number => {
  const uid = spawnSync("id", ["-u", ACCOUNT], { encoding: "utf8" }).stdout.trim();
  for (let i = 0; i < 20 && !existsSync(`/run/user/${uid}/bus`) && !existsSync(`/run/user/${uid}/systemd/private`); i++) spawnSync("sleep", ["0.5"]);   // the manager of a lingering account may still be starting
  return sh("runuser", ["-u", ACCOUNT, "--", "env", `XDG_RUNTIME_DIR=/run/user/${uid}`, "systemctl", "--user", ...args]);
};

const own = (path: string): number => sh("chown", ["-R", `${ACCOUNT}:${GROUP}`, path]);

const download = async (url: string): Promise<Uint8Array | null> => {
  try { const r = await fetch(url, { redirect: "follow" }); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; } catch { return null; }
};

/** One downloadable file of a release: its URL and the sha256 GitHub publishes for it (null when it publishes none). */
interface Artifact { readonly url: string; readonly sha256: string | null }

/** Downloads a file and returns its path in a fresh temporary directory, or null when it is missing or its sha256 differs from the digest GitHub publishes for it. A file with no published digest is accepted over HTTPS alone, and says so. */
const fetchVerified = async (name: string, a: Artifact): Promise<string | null> => {
  const bytes = await download(a.url);
  if (bytes === null) { console.error(`could not download ${name} from ${a.url}`); return null; }
  if (a.sha256 === null) console.log(`${name}: GitHub publishes no digest for this file; it is accepted over HTTPS alone`);
  else if (sha256Hex(bytes) !== a.sha256) { console.error(`${name}: the download does not match the digest published for it; nothing was installed`); return null; }
  else console.log(`${name}: sha256 ${a.sha256.slice(0, 12)}… matches the digest GitHub publishes`);
  const file = join(mkdtempSync(join(tmpdir(), "device-ops-")), basename(new URL(a.url).pathname));
  writeFileSync(file, bytes); return file;
};

/** The file of the latest release of `t.repo` whose name matches `pattern`. */
const latestAsset = async (t: Tool, pattern: RegExp | null): Promise<Artifact | null> => {
  if (pattern === null) return null;
  const d = await download(latestUrl(t.repo)); const rel = d === null ? null : decodeRelease(new TextDecoder().decode(d));
  const a = rel?.tag === "ok" ? rel.value.assets.find((x) => pattern.test(x.name)) : undefined;
  return a === undefined ? null : { url: a.url, sha256: expectedSha256(a, null) };
};

/** "deb" where apt and dpkg are, "rpm" where dnf or zypper and rpm are, else null (a plain archive is used). */
export const packageFamily = (): "deb" | "rpm" | null => (have("apt-get") && have("dpkg") ? "deb" : (have("dnf") || have("zypper")) && have("rpm") ? "rpm" : null);

/** Installs a missing program the way this distribution installs software: its own package, which puts it where the package puts it, or without a package manager of that kind the plain archive in the default place for it. Every file is checked against the digest GitHub publishes for it. */
const installTool = async (t: Tool): Promise<number> => {
  const family = packageFamily();
  const pkg = await latestAsset(t, family === "deb" ? t.deb : family === "rpm" ? t.rpm : null);
  if (pkg !== null) {
    const file = await fetchVerified(t.name, pkg); if (file === null) return 1;
    try {
      const code = family === "deb" ? sh("apt-get", ["install", "-y", file]) : have("dnf") ? sh("dnf", ["install", "-y", file]) : sh("zypper", ["--non-interactive", "--no-gpg-checks", "install", file]);
      if (code !== 0) return code;
      return 0;
    } finally { rmSync(dirname(file), { recursive: true, force: true }); }
  }
  const tar = await latestAsset(t, t.tar); if (tar === null) { console.error(`${t.name}: the latest release of ${t.repo} has no archive for this machine`); return 1; }
  const file = await fetchVerified(t.name, tar); if (file === null) return 1;
  try {
    mkdirSync(t.dir, { recursive: true });
    if (sh("tar", ["xzf", file, "-C", t.dir, `--strip-components=${t.strip}`, ...(t.dir === "/usr/local/bin" ? [t.name] : [])]) !== 0 || !existsSync(t.entry)) { console.error(`${t.name}: the archive does not hold ${t.entry}`); return 1; }
    chmodSync(t.entry, 0o755); return 0;
  } finally { rmSync(dirname(file), { recursive: true, force: true }); }
};

/** The version a tool reports, from the first x.y.z in the output of `<entry> --version`, or null. */
const toolVersion = (t: Tool): string | null => { const r = spawnSync(t.entry, ["--version"], { encoding: "utf8", timeout: 20_000 }); return /(\d+\.\d+\.\d+)/.exec(`${r.stdout ?? ""}${r.stderr ?? ""}`)?.[1] ?? null; };

/** Moves the tools that opt in (osquery) to the latest stable release of their repository: GitHub's latest release is never a pre-release, its published digest is checked, the service is restarted. Exit 0 also when nothing is newer. */
export const upgradeToolsCommand = async (): Promise<number> => {
  if (process.getuid?.() !== 0) { console.error("run as root: sudo device-ops root upgrade-tools"); return 1; }
  let code = 0;
  for (const t of tools().filter((x) => x.autoUpdate)) {
    const found = discover()[t.name] ?? null;
    if (found === null) { console.log(`${t.name}: not installed, nothing to update`); continue; }
    const d = await download(latestUrl(t.repo)); const rel = d === null ? null : decodeRelease(new TextDecoder().decode(d));
    if (rel === null || rel.tag === "err") { console.error(`${t.name}: could not read the latest release of ${t.repo}`); code = 1; continue; }
    const now = toolVersion({ ...t, entry: found });
    if (now !== null && compareVersions(rel.value.version, now) <= 0) { console.log(`${t.name}: ${now} is the latest (${rel.value.version})`); continue; }
    console.log(`${t.name}: ${now ?? "unknown"} -> ${rel.value.version}`);
    const r = await installTool(t); if (r !== 0) { code = r; continue; }
    sh("systemctl", ["try-restart", `${t.name}d.service`]);
    console.log(`${t.name}: now ${toolVersion({ ...t, entry: discover()[t.name] ?? t.entry }) ?? rel.value.version}`);
  }
  return code;
};

/** A program of this release (`device-pgdbp', `device-ops`) is an asset of the GitHub release of this binary's version; GitHub's published digest is the check. */
let releaseDir: string | null = null;   // `--from DIR`: an offline release folder (the files of a release and its SHA256SUMS), for machines that cannot reach GitHub

/** The asset from an offline release folder, accepted only with the sha256 that the folder's SHA256SUMS names for it. */
const assetFromFolder = (dir: string, asset: string): Uint8Array | null => {
  try {
    const sums = readFileSync(join(dir, "SHA256SUMS"), "utf8");
    const want = expectedSha256({ name: asset, url: asset, digest: null }, sums);
    const bytes = new Uint8Array(readFileSync(join(dir, asset)));
    return want !== null && sha256Hex(bytes) === want ? bytes : null;
  } catch { return null; }
};

const installAsset = async (asset: string, to: string, owner: "account" | "root"): Promise<number> => {
  if (releaseDir !== null) {
    const bytes = assetFromFolder(releaseDir, asset);
    if (bytes === null) { console.error(`${asset}: not in ${releaseDir}, or not matching its SHA256SUMS; nothing was installed`); return 1; }
    mkdirOwned(dirname(to)); writeFileSync(`${to}.new`, bytes, { mode: 0o755 }); renameSync(`${to}.new`, to);
    return owner === "account" ? own(to) : 0;
  }
  const d = await download(releaseUrl());
  const rel = d === null ? null : decodeRelease(new TextDecoder().decode(d));
  const found = rel?.tag === "ok" ? rel.value.assets.find((x) => x.name === asset) : undefined;
  const want = found === undefined ? null : expectedSha256(found, null);
  if (found === undefined || want === null) { console.error(`release v${VERSION} publishes no ${asset} with a digest, so it was not installed`); return 1; }
  const bytes = await download(found.url);
  if (bytes === null || sha256Hex(bytes) !== want) { console.error(`${asset}: missing or not matching the published digest; nothing was installed`); return 1; }
  mkdirOwned(dirname(to)); writeFileSync(`${to}.new`, bytes, { mode: 0o755 }); renameSync(`${to}.new`, to);
  return owner === "account" ? own(to) : 0;
};

/** Rewrites the sudo rule so it names the sha256 of the binary now in place; the old rule is replaced only after `visudo` accepts the new one. */
export const repinSudoers = (sha256: string): number => {
  const path = SUDOERS_PATH; writeFileSync(`${path}.new`, sudoersText(sha256), { mode: 0o440 });
  if (sh("visudo", ["-cf", `${path}.new`]) !== 0) { rmSync(`${path}.new`); return 1; }
  renameSync(`${path}.new`, path); return 0;
};

/** If an operator granted the fleet login its passwordless verbs (`sudoers --allow-upgrade USER`), the rule file is rewritten with the verbs of this program, for the same user and nothing wider; `visudo` must accept it first. Without that file nothing is created. */
export const refreshFleetRule = (): number => {
  if (!existsSync(UPGRADE_SUDOERS_PATH)) return 0;
  const user = /^([a-z_][a-z0-9_-]{0,31}) ALL=\(root\) NOPASSWD:/m.exec(readFileSync(UPGRADE_SUDOERS_PATH, "utf8"))?.[1];
  if (user === undefined || !isLoginName(user)) return 0;
  const text = upgradeRuleText(user); if (readFileSync(UPGRADE_SUDOERS_PATH, "utf8") === text) return 0;
  writeFileSync(`${UPGRADE_SUDOERS_PATH}.new`, text, { mode: 0o440 });
  if (sh("visudo", ["-cf", `${UPGRADE_SUDOERS_PATH}.new`]) !== 0) { rmSync(`${UPGRADE_SUDOERS_PATH}.new`); return 1; }
  renameSync(`${UPGRADE_SUDOERS_PATH}.new`, UPGRADE_SUDOERS_PATH); return 0;
};

/** Device-query listens on every address, which is safe because other machines must use TLS and the elevated user may log in only from the machine itself. An address the owner wrote in the secrets file is kept; the loopback address of an older install is replaced, unless the file `query-loopback-only` is in the configuration folder. */
export const ensureQueryListen = (): void => {
  const text = existsSync(PGDBP_ENV) ? readFileSync(PGDBP_ENV, "utf8") : null;
  if (text === null) return;
  const wanted = existsSync(`${dirname(PGDBP_ENV)}/query-loopback-only`) ? "127.0.0.1" : "0.0.0.0";
  const line = /^DEVICE_PGDBP_HOST=(.*)$/m.exec(text);
  const next = line === null ? `${text.endsWith("\n") ? text : `${text}\n`}DEVICE_PGDBP_HOST=${wanted}\n` : line[1] === "127.0.0.1" || line[1] === "0.0.0.0" ? text.replace(/^DEVICE_PGDBP_HOST=.*$/m, `DEVICE_PGDBP_HOST=${wanted}`) : text;
  if (next !== text) writeFileSync(PGDBP_ENV, next, { mode: 0o600 });
};

const run = async (s: Step, binary: string): Promise<number> => {
  switch (s.tag) {
    case "packages": return installPackages(s.names);
    case "account": return quiet("id", [s.name]) === 0 ? 0 : (quiet("groupadd", ["-f", GROUP]), sh("useradd", ["-m", "-d", HOME, "-g", GROUP, "-s", "/bin/bash", s.name])) === 0 ? (quiet("usermod", ["-aG", "systemd-journal", s.name]), quiet("usermod", ["-aG", "adm", s.name]), sh("usermod", ["-p", "*", s.name])) : 1;
    case "dir": if (s.owner === "account") mkdirOwned(s.path); else mkdirSync(s.path, { recursive: true }); chmodSync(s.path, s.mode); return s.owner === "account" ? own(s.path) : 0;
    case "binary": { mkdirOwned(dirname(s.to)); copyFileSync(binary, `${s.to}.new`); chmodSync(`${s.to}.new`, 0o755); renameSync(`${s.to}.new`, s.to); return sh("chown", [`${ACCOUNT}:${GROUP}`, s.to]); }
    case "rootbinary": { mkdirSync(dirname(s.to), { recursive: true }); copyFileSync(binary, `${s.to}.new`); chmodSync(`${s.to}.new`, 0o755); renameSync(`${s.to}.new`, s.to); return sh("chown", ["root:root", s.to]); }
    case "sudoers": { writeFileSync(`${s.path}.new`, s.text, { mode: 0o440 }); if (sh("visudo", ["-cf", `${s.path}.new`]) !== 0) { rmSync(`${s.path}.new`); return 1; } renameSync(`${s.path}.new`, s.path); return 0; }
    case "tool": return installTool(s.tool);
    case "asset": return installAsset(s.asset, s.to, s.owner);
    case "file": { if (s.keep && existsSync(s.path)) return 0; mkdirOwned(dirname(s.path)); if (s.owner === "root" && existsSync(s.path) && readFileSync(s.path, "utf8") !== s.text && !existsSync(`${s.path}.before-device-ops`)) copyFileSync(s.path, `${s.path}.before-device-ops`); writeFileSync(s.path, s.text, { mode: s.mode }); return s.owner === "account" ? own(s.path) : 0; }
    case "group": { quiet("usermod", ["-aG", s.group, s.user]); return 0; }
    case "service": { sh("systemctl", ["daemon-reload"]); return sh("systemctl", ["enable", s.unit]) === 0 ? sh("systemctl", ["restart", s.unit]) : 1; }
    case "service-try": { sh("systemctl", ["daemon-reload"]); if (sh("systemctl", ["enable", s.unit]) !== 0 || sh("systemctl", ["restart", s.unit]) !== 0) console.error(`${s.unit}: did not start; the scheduled compliance results need it (journalctl -u ${s.unit})`); return 0; }
    case "link": { mkdirSync(dirname(s.path), { recursive: true }); rmSync(s.path, { force: true }); symlinkSync(s.target, s.path); return 0; }
    case "absent": { rmSync(s.path, { force: true }); return 0; }
    case "acl": { if (have("setfacl")) { for (let i = 0; i < 20 && !existsSync(s.path); i++) spawnSync("sleep", ["0.5"]); if (existsSync(s.path)) { quiet("setfacl", ["-R", "-m", `u:${s.user}:rX`, s.path]); quiet("setfacl", ["-d", "-m", `u:${s.user}:rX`, s.path]); } } return 0; }
    case "linger": return sh("loginctl", ["enable-linger", s.name]);
    case "unit": { mkdirOwned(dirname(s.path)); writeFileSync(s.path, s.text); own(s.path); return s.enable ? userSystemctl(["enable", "--now", s.path.split("/").at(-1) ?? ""]) : 0; }
  }
};

/** Where each program is already on this machine, or null. */
export const discover = (): Found => Object.fromEntries(tools().map((t) => [t.name, t.candidates.find((c) => existsSync(c)) ?? (have(t.name === "osquery" ? "osqueryd" : t.name) ? spawnSync("sh", ["-c", `command -v ${t.name === "osquery" ? "osqueryd" : t.name}`], { encoding: "utf8" }).stdout.trim() : null) ?? null]));

const installedVersion = (file: string): string | null => { try { return readFileSync(file, "utf8").trim(); } catch { return null; } };

const runAll = async (steps: readonly Step[], binary: string): Promise<number> => {
  for (const s of steps) { const code = await run(s, binary); if (code !== 0) { console.error(`stopped at step "${s.tag}"`); return code; } }
  return 0;
};

/** Whether the collector at `path` came with a package that runs it as a system service (so its defaults are used and configured), as opposed to a bare binary that device-ops runs itself. */
export const packageManaged = (path: string | null): boolean => path !== null && quiet("systemctl", ["cat", "otelcol-contrib.service"]) === 0;

/** Discover what is on the machine, install what is missing, bring device-query and device-ops to this release, then discover again (an install puts a program where its package says) and write the configuration and units for the paths in use. */
export const ensureCommand = async (binary: string, from: string | null = null): Promise<number> => {
  releaseDir = from;
  if (process.getuid?.() !== 0) { console.error("run as root: sudo device-ops ensure"); return 1; }
  // A newer binary run with `ensure` brings the machine to its own state: the account's copy, the sudo pin and the root-owned copy follow it.
  const upgrading = resolve(binary) !== BIN && existsSync(BIN);
  const first = upgrading ? await runAll(installPlan(createHash("sha256").update(readFileSync(binary)).digest("hex")), binary) : await runAll([{ tag: "rootbinary", to: ROOT_BIN }], binary);
  if (first !== 0) return first;
  if (existsSync(BIN) && repinSudoers(createHash("sha256").update(readFileSync(BIN)).digest("hex")) !== 0) return 1;   // the account's sudo rule always lists the verbs of the program that runs ensure
  if (refreshFleetRule() !== 0) return 1;   // a granted fleet login gets the verbs of this program too, never more users and never more than fleetVerbs
  if (existsSync("/etc/device-ops/events") && readFileSync("/etc/device-ops/events", "utf8").trim() === "on" && quiet("systemctl", ["is-active", "-q", "auditd"]) === 0) console.log("events: auditd is running and owns the kernel audit socket, so osquery file and process events are not started (stop auditd, or leave the switch off)");
  const before = discover();
  for (const t of tools()) console.log(`${t.name}: ${before[t.name] !== null && before[t.name] !== undefined ? `using ${before[t.name]}` : `not found, installing${packageFamily() === null ? " from its archive" : ` with ${packageFamily()}`}`}`);
  let code = await runAll(ensureInstallSteps(before, VERSION, installedVersion(PGDBP_VERSION_FILE)), binary);
  if (code !== 0) return code;
  const used = discover();
  const collector = packageManaged(used["otelcol-contrib"] ?? null) ? "system" : "user";
  code = await runAll(ensureConfigSteps(used, randomBytes(24).toString("hex"), collector, randomBytes(24).toString("hex")), binary);
  if (code === 0) code = ensureTlsCert();   // device-query answers a TLS request from other machines with this device's own certificate
  if (code === 0) ensureQueryListen();
  if (code === 0) userSystemctl(["daemon-reload"]);
  if (code === 0) for (const unit of ["device-ops-pgdbp.service", "device-ops-login-watch.service"]) userSystemctl(["try-restart", unit]);   // services that stay up run the program they started with: a new program or new tables need a restart
  if (code === 0) code = await forensicsMain("apply");   // crash evidence: persistent journal, heartbeat, boot ledger, clean-stop marker, watchdog
  if (code === 0) writeMachineFacts();
  if (code === 0 && existsSync("/run/systemd/system")) quiet("systemctl", ["start", "--no-block", "device-ops-comply-root.service"]);   // every install, upgrade and ensure collects fresh compliance evidence now, so a change shows in the data at once   // the serial and board are root-only: leave them where the account's mails can read them
  return code;
};

/** Records another account than the one this process was started with and runs the install again as that account, since every path of the program is made from the account when it starts. */
const chooseAccount = (wanted: Account, from: string | null): number | null => {
  if (wanted.name === account.name && wanted.group === account.group && wanted.home === account.home) return null;
  const checked = checkAccount(wanted); if (checked.tag === "err") { console.error(checked.error); return 1; }
  if (existsSync(ACCOUNT_FILE) || quiet("id", [account.name]) === 0) { console.error(`this machine already uses the account ${account.name} (home ${account.home}); \`device-ops uninstall\` first to choose another, so that no second account is made`); return 1; }
  mkdirSync(dirname(ACCOUNT_FILE), { recursive: true }); writeFileSync(ACCOUNT_FILE, accountText(wanted));
  return spawnSync(process.execPath, ["install", ...(from === null ? [] : ["--from", from])], { stdio: "inherit" }).status ?? 1;
};

export const installCommand = async (binary: string, from: string | null = null, wanted: Partial<Account> = {}): Promise<number> => {
  if (process.getuid?.() !== 0) { console.error("run as root: sudo ./device-ops install"); return 1; }
  const name = wanted.name ?? account.name;
  const again = chooseAccount({ name, group: wanted.group ?? (wanted.name === undefined ? account.group : name), home: wanted.home ?? (wanted.name === undefined ? account.home : `/home/${name}`) }, from);
  if (again !== null) return again;
  if (!existsSync(ACCOUNT_FILE)) { mkdirSync(dirname(ACCOUNT_FILE), { recursive: true }); writeFileSync(ACCOUNT_FILE, accountText(account)); }   // the choice is always on record, also when it is the default
  const sha = createHash("sha256").update(readFileSync(binary)).digest("hex");
  const code = await runAll(installPlan(sha), binary);
  if (code !== 0) return code;
  console.log(`installed to ${HOME}/.local/bin/device-ops as account ${ACCOUNT}; sudo rule pinned to sha256 ${sha.slice(0, 12)}…`);
  return ensureCommand(binary, from);
};

export const uninstallCommand = (): number => {
  if (process.getuid?.() !== 0) { console.error("run as root: sudo device-ops uninstall"); return 1; }
  console.log(`removing: ${uninstallPlan().join(", ")}`);
  quiet("loginctl", ["disable-linger", ACCOUNT]); quiet("pkill", ["-u", ACCOUNT]);
  rmSync("/etc/sudoers.d/device-ops", { force: true }); rmSync(ROOT_BIN, { force: true }); rmSync(ACCOUNT_FILE, { force: true });
  return sh("userdel", ["-r", ACCOUNT]);
};
