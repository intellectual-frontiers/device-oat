/** `device-ops root <verb>`: the one root entry point of the s-device-ops account. Logs to the journal, mails, then runs. */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostname } from "node:os";
import { TLS_CERT, makeTlsCert, publishTlsInfo, readPreviousCert, readTlsInfo } from "../install/tls.ts";
import { CERTIFICATE_ROTATED_LABEL, certificateRotatedOf, newReaderPassword, withReaderPassword } from "../install/rotate.ts";
import { dbAccessOf, readerLogin } from "../install/dbaccess.ts";
import { type Paths } from "../core/paths.ts";
import { parseJobs } from "../readiness/jobs.ts";
import { ACCOUNT, BIN, GROUP, HOME, ROOT_BIN, isRootVerb, rootVerbs, type RootVerb } from "../update/sudoers.ts";
import { upgradeCommand, upgradePackagesCommand } from "./updatecmd.ts";
import { ensureCommand, upgradeToolsCommand, userSystemctl } from "./install.ts";
import { sendNotice } from "./notice.ts";
import { parseDeviceView } from "../ledger/views.ts";
import { assertNever } from "../core/result.ts";

// @satisfies 024-FR-010
export const rootCommand = async (paths: Paths, verb: string, runSoak: () => Promise<number>): Promise<number> => {
  if (!isRootVerb(verb)) { console.error(`device-ops root: "${verb}" is not allowed. Allowed: ${rootVerbs.join(", ")}`); return 126; }
  const who = process.env["SUDO_USER"] ?? "unknown"; const from = process.env["SSH_CLIENT"]?.split(" ")[0] ?? "no ssh client";
  const line = `${who} ran "root ${verb}" from ${from}`;
  spawnSync("logger", ["-t", "device-ops-root", line]);                                  // journald: the audit trail on the machine
  if (verb !== "status" && verb !== "smart-read" && verb !== "readiness" && verb !== "readiness-oscal") await sendNotice(paths, "DEVICE-OPS ROOT ACTION", `${line}.\n\nOnly the commands in /etc/sudoers.d/device-ops can be run this way; the result follows in its own mail where the action sends one.${verb === "rotate-reader" ? "\n\nThe password of the read-only device-query login was replaced: whatever holds the old one (a PostgreSQL user mapping, a saved DBeaver connection) must be given the new one from `sudo device-ops root db-access`." : ""}`);   // and one mail per action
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
  const login = readerLogin(text);
  if (login.tag === "err") { console.error(`device-ops root db-access: ${login.error}`); return 1; }
  let certificate = ""; try { certificate = readFileSync(TLS_CERT, "utf8"); } catch { /* no certificate yet: the loopback login still works */ }
  console.log(JSON.stringify(dbAccessOf(login.value, hostname(), certificate, readTlsInfo(), readPreviousCert()))); return 0;
};

/** Gives the reader login of device-query a new password, restarts the service so it takes it, and prints the new typed login. Spec 032 FR-006. */
const rotateReader = (): number => {
  const file = `${HOME}/.config/device-ops/pgdbp.env`;
  let text = ""; try { text = readFileSync(file, "utf8"); } catch { console.error("device-ops root rotate-reader: pgdbp.env not found (run `ensure`)"); return 1; }
  const next = withReaderPassword(text, newReaderPassword());
  if (next.tag === "err") { console.error(`device-ops root rotate-reader: ${next.error}`); return 1; }
  writeFileSync(file, next.value, { mode: 0o600 }); spawnSync("chown", [`${ACCOUNT}:${GROUP}`, file]);
  userSystemctl(["try-restart", "device-ops-pgdbp.service"]);
  return dbAccess();
};

/** Makes a new device-query certificate at once, keeps the old one beside it (previous.crt, named in the rotation record), restarts device-query, mails the typed `device.certificate.rotated` and prints the new `DbAccess`. A gatherer that holds the old fingerprint pins the new one on its own; anything else is a candidate for a person. Spec 032 FR-007. */
const rotateCert = async (paths: Paths): Promise<number> => {
  const code = makeTlsCert(true); if (code !== 0) return code;
  publishTlsInfo();
  userSystemctl(["try-restart", "device-ops-pgdbp.service"]);
  const tls = readTlsInfo(), machineId = (() => { try { return readFileSync("/etc/machine-id", "utf8").trim(); } catch { return ""; } })();
  await sendNotice(paths, CERTIFICATE_ROTATED_LABEL, `The device-query certificate of ${hostname()} was replaced.\n\nNew fingerprint (SHA-256): ${tls.fingerprintSha256}\nReplaced:              ${tls.previousFingerprintSha256 || "(none)"}\nValid until:           ${tls.notAfter}\n\nA gatherer that pinned the replaced fingerprint may pin the new one. Anything else needs a person to approve it.`, { certificateRotated: (() => { const r = certificateRotatedOf(hostname(), machineId, tls); return { ...r, tls: { ...r.tls } }; })() });
  return dbAccess();
};

/** `root install-view`: one view definition (JSON) on standard input becomes a file in the views folder of the account. The definition goes through the same checks a device applies when it loads one (one read-only SELECT with a LIMIT, no denied table, the hash); nothing else is written, and the file name is the view's name, so the verb takes no argument and cannot write anywhere else. device-query is restarted so that it serves the view, and the next collection announces it. */
const installView = (): number => {
  let text = ""; try { text = readFileSync(0, "utf8"); } catch { console.error("install-view: nothing on standard input"); return 1; }
  let j: unknown; try { j = JSON.parse(text); } catch { console.error("install-view: the input is not JSON"); return 1; }
  const r = parseDeviceView(j); if (r.tag === "err") { console.error(`install-view: ${r.error}`); return 1; }
  const dir = join(HOME, ".config", "device-ops", "views"), file = join(dir, `${r.value.name}.json`);
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  writeFileSync(file, `${JSON.stringify({ ...r.value }, null, 2)}\n`, { mode: 0o644 }); chmodSync(file, 0o644);
  for (const p of [dir, file]) spawnSync("chown", [`${ACCOUNT}:${GROUP}`, p]);
  userSystemctl(["try-restart", "device-ops-pgdbp.service"]);   // device-query reads the views folder when it starts
  spawnSync("systemctl", ["start", "--no-block", "device-ops-comply-root.service"]);
  console.log(JSON.stringify({ installed: r.value.name, version: r.value.version, sha256: r.value.sha256 }));
  return 0;
};

/** `root install-jobs`: the jobs of this machine (JSON on standard input) become `jobs.json` in the account's state folder, after the same check the readiness run applies; the verb takes no argument and writes nowhere else (spec 033 FR-018). */
// @satisfies 033-FR-018
const installJobs = (): number => {
  let text = ""; try { text = readFileSync(0, "utf8"); } catch { console.error("install-jobs: nothing on standard input"); return 1; }
  let j: unknown; try { j = JSON.parse(text); } catch { console.error("install-jobs: the input is not JSON"); return 1; }
  const r = parseJobs(j); if (r.tag === "err") { console.error(`install-jobs: ${r.error}`); return 1; }
  const dir = `${HOME}/.local/state/device-ops`, file = `${dir}/jobs.json`;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(j, null, 2)}\n`, { mode: 0o600 }); chmodSync(file, 0o600);
  for (const p of [dir, file]) spawnSync("chown", [`${ACCOUNT}:${GROUP}`, p]);
  console.log(JSON.stringify({ installed: "jobs.json", jobs: r.value.map((x) => x.name) }));
  return 0;
};

/** `root hardware-errors`: the kernel's own lines about machine checks, hardware errors, firmware errors and watchdogs, for this boot and the one before, read-only (the journal is root's to read). Nothing is changed (spec 033). */
const hardwareErrors = (): number => {
  let status = 0;
  for (const boot of ["0", "-1"]) {
    const r = spawnSync("/usr/bin/journalctl", ["-k", "-b", boot, "--no-pager", "-q", "-o", "short-iso"], { encoding: "utf8", maxBuffer: 64 << 20 });
    console.log(`== boot ${boot} ==`);
    if (r.status !== 0) { console.log("(not available)"); status = status === 0 ? 0 : status; continue; }
    const lines = r.stdout.split("\n").filter((l) => /hardware error|\bmce\b|machine check|BERT|APEI|watchdog|firmware bug|EDAC|thermal|MCE/i.test(l));
    console.log(lines.slice(0, 80).join("\n"));
    if (lines.length > 80) console.log(`... and ${lines.length - 80} more lines`);
  }
  return status;
};

/** Runs the readiness check as the account (it owns the state, the ledger and the mail), then puts the one-line banner where every login can read it: a root-owned copy in /etc/motd.d and /etc/issue.d, because the account's home is private. Prints the typed report. Spec 033 FR-006, FR-009. */
const readinessVerb = (): number => {
  const home = `${HOME}/.local/state/device-ops`;
  const r = spawnSync("/usr/sbin/runuser", ["-u", ACCOUNT, "--", "env", `HOME=${HOME}`, BIN, "oat", "readiness", "--json"], { stdio: ["ignore", "inherit", "inherit"] });
  let banner = ""; try { banner = readFileSync(`${home}/readiness.banner`, "utf8"); } catch { /* the run did not get as far as the banner */ }
  if (banner !== "") for (const f of ["/etc/motd.d/20-device-ops-readiness", "/etc/issue.d/20-device-ops-readiness.issue"]) { try { mkdirSync(f.slice(0, f.lastIndexOf("/")), { recursive: true }); writeFileSync(f, banner, { mode: 0o644 }); chmodSync(f, 0o644); } catch { /* best effort */ } }
  return r.status ?? 1;
};

/** Prints the OSCAL document the last readiness run wrote (root reads what the private home holds). */
const readinessOscal = (): number => {
  try { process.stdout.write(readFileSync(`${HOME}/.local/state/device-ops/reports/readiness.oscal.json`, "utf8")); return 0; } catch { console.error("device-ops root readiness-oscal: no readiness run has written a document yet (run `root readiness`)"); return 1; }
};

/** A reboot rehearsal: note the daemons that are running as the account, then reboot on purpose. Refuses a machine that booted less than ten minutes ago (no loop) and one whose last rehearsal has not been judged yet. */
// @satisfies 033-FR-015
const rehearseReboot = (): number => {
  let up = 0; try { up = Number(readFileSync("/proc/uptime", "utf8").split(" ")[0]); } catch { /* no uptime: refuse below */ }
  if (!(up >= 600)) { console.error("device-ops root rehearse-reboot: refused, the machine booted less than ten minutes ago"); return 1; }
  if (existsSync(`${HOME}/.local/state/device-ops/reboot-rehearsal-pending.json`)) { console.error("device-ops root rehearse-reboot: refused, the last rehearsal has not been judged yet (run: device-ops root readiness)"); return 1; }
  const n = spawnSync("/usr/sbin/runuser", ["-u", ACCOUNT, "--", "env", `HOME=${HOME}`, BIN, "oat", "rehearse"], { stdio: ["ignore", "inherit", "inherit"] });
  if (n.status !== 0) return n.status ?? 1;
  console.log("rebooting on purpose in 5 seconds; the next readiness run judges the boot");
  spawnSync("/usr/bin/systemd-run", ["--unit=device-ops-rehearsal-reboot", "--collect", "--on-active=5", "/usr/bin/systemctl", "reboot"], { stdio: "inherit" });
  return 0;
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
    case "rotate-reader": return rotateReader();
    case "rotate-cert": return rotateCert(paths);
    case "install-view": return installView();
    case "install-jobs": return installJobs();
    case "hardware-errors": return hardwareErrors();
    case "readiness-drill": return spawnSync("/usr/sbin/runuser", ["-u", ACCOUNT, "--", "env", `HOME=${HOME}`, BIN, "oat", "readiness-drill"], { stdio: "inherit" }).status ?? 1;
    case "readiness": return readinessVerb();
    case "readiness-oscal": return readinessOscal();
    case "rehearse-reboot": return rehearseReboot();
    case "status": return spawnSync("/usr/sbin/runuser", ["-u", ACCOUNT, "--", "env", `HOME=${HOME}`, BIN, "oat", "status", "--json"], { stdio: "inherit" }).status ?? 1;
    case "restart-otelcol": return spawnSync("/usr/bin/systemctl", ["cat", "otelcol-contrib.service"]).status === 0 ? (spawnSync("/usr/bin/systemctl", ["restart", "otelcol-contrib.service"]).status ?? 1) : userSystemctl(["restart", "device-ops-otelcol.service"]);
    default: return assertNever(verb, "RootVerb");
  }
};
