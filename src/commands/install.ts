/** Runs the install plan on this machine: needs root, changes nothing that is already right. */
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, renameSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { installPlan, uninstallPlan, type Step } from "../install/deploy.ts";
import { ACCOUNT, HOME } from "../update/sudoers.ts";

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

const run = (s: Step, binary: string): number => {
  switch (s.tag) {
    case "packages": return installPackages(s.names);
    case "account": return quiet("id", [s.name]) === 0 ? 0 : sh("useradd", ["-m", "-s", "/bin/bash", s.name]) === 0 ? sh("usermod", ["-p", "*", s.name]) : 1;
    case "dir": mkdirSync(s.path, { recursive: true, mode: s.mode }); return sh("chown", ["-R", `${ACCOUNT}:${ACCOUNT}`, s.path]);
    case "binary": { mkdirSync(dirname(s.to), { recursive: true }); copyFileSync(binary, `${s.to}.new`); chmodSync(`${s.to}.new`, 0o755); renameSync(`${s.to}.new`, s.to); return sh("chown", [`${ACCOUNT}:${ACCOUNT}`, s.to]); }
    case "sudoers": { writeFileSync(`${s.path}.new`, s.text, { mode: 0o440 }); if (sh("visudo", ["-cf", `${s.path}.new`]) !== 0) { rmSync(`${s.path}.new`); return 1; } renameSync(`${s.path}.new`, s.path); return 0; }
    case "linger": return sh("loginctl", ["enable-linger", s.name]);
    case "unit": { mkdirSync(dirname(s.path), { recursive: true }); writeFileSync(s.path, s.text); return sh("chown", [`${ACCOUNT}:${ACCOUNT}`, s.path]); }
    default: return 1;
  }
};

export const installCommand = (binary: string): number => {
  if (process.getuid?.() !== 0) { console.error("run as root: sudo ./device-oat install"); return 1; }
  const sha = createHash("sha256").update(readFileSync(binary)).digest("hex");
  for (const s of installPlan(sha)) { const code = run(s, binary); if (code !== 0) { console.error(`install stopped at step "${s.tag}"`); return code; } }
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
