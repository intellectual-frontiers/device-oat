/** `device-ops root <verb>`: the one root entry point of the s-device-ops account. Logs to the journal, mails, then runs. */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { TLS_CERT, fingerprintOf } from "../install/tls.ts";
import { type Paths } from "../core/paths.ts";
import { ACCOUNT, BIN, GROUP, HOME, ROOT_BIN, isRootVerb, rootVerbs, type RootVerb } from "../update/sudoers.ts";
import { upgradeCommand, upgradePackagesCommand } from "./updatecmd.ts";
import { ensureCommand, upgradeToolsCommand, userSystemctl } from "./install.ts";
import { sendNotice } from "./notice.ts";
import { assertNever } from "../core/result.ts";

// @satisfies 024-FR-010
export const rootCommand = async (paths: Paths, verb: string, runSoak: () => Promise<number>): Promise<number> => {
  if (!isRootVerb(verb)) { console.error(`device-ops root: "${verb}" is not allowed. Allowed: ${rootVerbs.join(", ")}`); return 126; }
  const who = process.env["SUDO_USER"] ?? "unknown"; const from = process.env["SSH_CLIENT"]?.split(" ")[0] ?? "no ssh client";
  const line = `${who} ran "root ${verb}" from ${from}`;
  spawnSync("logger", ["-t", "device-ops-root", line]);                                  // journald: the audit trail on the machine
  if (verb !== "status" && verb !== "smart-read") await sendNotice(paths, "DEVICE-OPS ROOT ACTION", `${line}.\n\nOnly the commands in /etc/sudoers.d/device-ops can be run this way; the result follows in its own mail where the action sends one.`);   // and one mail per action
  return runVerb(paths, verb, runSoak);
};

/** Read-only: SMART of every whole disk, as one JSON object { "/dev/x": smartctl json }, for the account whose own run cannot talk to a disk's admin interface. */
const smartRead = (): number => {
  const l = spawnSync("lsblk", ["-dnpo", "NAME,TYPE"], { encoding: "utf8" });
  const out: Record<string, unknown> = {};
  for (const line of (l.stdout ?? "").split("\n")) {
    const [name, type] = line.trim().split(/\s+/); if (name === undefined || type !== "disk") continue;
    const r = spawnSync("smartctl", ["-a", "-j", name], { encoding: "utf8", timeout: 30_000 });
    try { out[name] = JSON.parse(r.stdout ?? ""); } catch { /* no JSON for this disk */ }
  }
  console.log(JSON.stringify(out)); return 0;
};

/** How to log in to device-query as its READ-ONLY role: loopback address, port, database, user and password, as one JSON line. The elevated role is never printed. This is the only verb that shows a secret; its use is mailed. */
const dbAccess = (): number => {
  let text = ""; try { text = readFileSync(`${HOME}/.config/device-ops/pgdbp.env`, "utf8"); } catch { console.error("device-ops root db-access: pgdbp.env not found (run `ensure`)"); return 1; }
  const kv = Object.fromEntries(text.split("\n").flatMap((l) => { const m = /^([A-Z_]+)=(.*)$/.exec(l); return m?.[1] === undefined || m[2] === undefined ? [] : [[m[1], m[2]] as const]; }));
  const user = kv["DEVICE_PGDBP_USER"], password = kv["DEVICE_PGDBP_PASSWORD"];
  if (user === undefined || password === undefined) { console.error("device-ops root db-access: no reader login in pgdbp.env"); return 1; }
  let certificate = ""; try { certificate = readFileSync(TLS_CERT, "utf8"); } catch { /* no certificate yet: the loopback login still works */ }
  console.log(JSON.stringify({
    role: "reader (read-only)", database: "device", user, password, port: 5433,
    fromOtherMachines: { host: hostname(), sslmode: "verify-full", note: "TLS is required; give the certificate below as sslrootcert (or accept its fingerprint), or use sslmode=require to encrypt without checking who answers", fingerprintSha256: certificate === "" ? "" : fingerprintOf(certificate), certificate },
    fromThisMachineOrThroughATunnel: { host: "127.0.0.1", sslmode: "disable or prefer" },
  })); return 0;
};

const runVerb = async (paths: Paths, verb: RootVerb, runSoak: () => Promise<number>): Promise<number> => {
  switch (verb) {
    case "ensure": return ensureCommand(process.execPath);
    case "upgrade-check": return upgradeCommand(paths, "check", null);
    case "upgrade": return upgradeCommand(paths, "now", null);
    case "upgrade-packages": return upgradePackagesCommand(paths);
    case "upgrade-tools": return upgradeToolsCommand();
    case "soak-now": return runSoak();
    // The acceptance test belongs to the account (its state, ledger and reports): start it as that account in a detached unit, and read its status the same way. The unit runs the root-owned copy of the program (never an account-owned file with extra rights) and gets only what raw disk reads and SMART need: the `disk` group and CAP_SYS_RAWIO.
    case "test-now": { const r = spawnSync("/usr/bin/systemd-run", ["--unit=device-ops-acceptance", "--collect", `--uid=${ACCOUNT}`, `--gid=${GROUP}`, "-p", "SupplementaryGroups=disk", "-p", "AmbientCapabilities=CAP_SYS_RAWIO", `--setenv=HOME=${HOME}`, `--working-directory=${HOME}`, ROOT_BIN, "oat", "test", "--depth", "standard"], { stdio: "inherit" }); if (r.status === 0) console.log("the acceptance test runs as a unit named device-ops-acceptance; read it with `sudo device-ops root status`"); return r.status ?? 1; }
    case "smart-read": return smartRead();
    case "db-access": return dbAccess();
    case "status": return spawnSync("/usr/sbin/runuser", ["-u", ACCOUNT, "--", "env", `HOME=${HOME}`, BIN, "oat", "status", "--json"], { stdio: "inherit" }).status ?? 1;
    case "restart-otelcol": return spawnSync("/usr/bin/systemctl", ["cat", "otelcol-contrib.service"]).status === 0 ? (spawnSync("/usr/bin/systemctl", ["restart", "otelcol-contrib.service"]).status ?? 1) : userSystemctl(["restart", "device-ops-otelcol.service"]);
    default: return assertNever(verb, "RootVerb");
  }
};
