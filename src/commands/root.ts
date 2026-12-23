/** `device-ops root <verb>`: the one root entry point of the s-device-ops account. Logs to the journal, mails, then runs. */
import { spawnSync } from "node:child_process";
import { type Paths } from "../core/paths.ts";
import { isRootVerb, rootVerbs, type RootVerb } from "../update/sudoers.ts";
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
  await sendNotice(paths, "DEVICE-OPS ROOT ACTION", `${line}.\n\nOnly the commands in /etc/sudoers.d/device-ops can be run this way; the result follows in its own mail where the action sends one.`);   // and one mail per action
  return runVerb(paths, verb, runSoak);
};

const runVerb = async (paths: Paths, verb: RootVerb, runSoak: () => Promise<number>): Promise<number> => {
  switch (verb) {
    case "ensure": return ensureCommand(process.execPath);
    case "upgrade-check": return upgradeCommand(paths, "check", null);
    case "upgrade": return upgradeCommand(paths, "now", null);
    case "upgrade-packages": return upgradePackagesCommand(paths);
    case "upgrade-tools": return upgradeToolsCommand();
    case "soak-now": return runSoak();
    case "restart-otelcol": return spawnSync("/usr/bin/systemctl", ["cat", "otelcol-contrib.service"]).status === 0 ? (spawnSync("/usr/bin/systemctl", ["restart", "otelcol-contrib.service"]).status ?? 1) : userSystemctl(["restart", "device-ops-otelcol.service"]);
    default: return assertNever(verb, "RootVerb");
  }
};
