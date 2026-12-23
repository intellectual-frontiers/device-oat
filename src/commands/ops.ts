/** `device-oat ops <verb>`: the one root entry point of the s-device-ops account. Logs to the journal, mails, then runs. */
import { spawnSync } from "node:child_process";
import { type Paths } from "../core/paths.ts";
import { ACCOUNT, isOpsVerb, opsVerbs, type OpsVerb } from "../update/sudoers.ts";
import { upgradeCommand, upgradePackagesCommand } from "./updatecmd.ts";
import { ensureCommand } from "./install.ts";
import { sendNotice } from "./notice.ts";
import { assertNever } from "../core/result.ts";

// @satisfies 024-FR-010
export const opsCommand = async (paths: Paths, verb: string, runSoak: () => Promise<number>): Promise<number> => {
  if (!isOpsVerb(verb)) { console.error(`device-oat ops: "${verb}" is not allowed. Allowed: ${opsVerbs.join(", ")}`); return 126; }
  const who = process.env["SUDO_USER"] ?? "unknown"; const from = process.env["SSH_CLIENT"]?.split(" ")[0] ?? "no ssh client";
  const line = `${who} ran "ops ${verb}" from ${from}`;
  spawnSync("logger", ["-t", "device-oat-ops", line]);                                  // journald: the audit trail on the machine
  await sendNotice(paths, "OPS ACTION", `${line}.\n\nOnly the commands in /etc/sudoers.d/device-oat can be run this way; the result follows in its own mail where the action sends one.`);   // and one mail per action
  return runVerb(paths, verb, runSoak);
};

const runVerb = async (paths: Paths, verb: OpsVerb, runSoak: () => Promise<number>): Promise<number> => {
  switch (verb) {
    case "ensure": return ensureCommand(process.execPath);
    case "upgrade-check": return upgradeCommand(paths, "check", null);
    case "upgrade": return upgradeCommand(paths, "now", null);
    case "upgrade-packages": return upgradePackagesCommand(paths);
    case "soak-now": return runSoak();
    case "restart-otelcol": return (spawnSync("/usr/bin/systemctl", ["cat", "otelcol-contrib.service"]).status === 0 ? spawnSync("/usr/bin/systemctl", ["restart", "otelcol-contrib.service"]) : spawnSync("/usr/bin/systemctl", [`--machine=${ACCOUNT}@.host`, "--user", "restart", "device-ops-otelcol.service"])).status ?? 1;
    default: return assertNever(verb, "OpsVerb");
  }
};
