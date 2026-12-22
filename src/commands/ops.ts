/** `device-oat ops <verb>`: the one root entry point of the s-device-ops account. Logs to the journal, mails, then runs. */
import { spawnSync } from "node:child_process";
import { type Paths } from "../core/paths.ts";
import { isOpsVerb, opsVerbs, type OpsVerb } from "../update/sudoers.ts";
import { adoptCommand, aptUpgradeCommand, EXIT_NOT_ADOPTED, EXIT_NOT_NOW, lockBusy, selfUpdateCommand } from "./updatecmd.ts";
import { sendNotice } from "./notice.ts";
import { readAdoption } from "../update/selfupdate.ts";
import { assertNever } from "../core/result.ts";

// @satisfies 024-FR-010
export const opsCommand = async (paths: Paths, verb: string, runSoak: () => Promise<number>, runRelease: () => Promise<number>): Promise<number> => {
  if (!isOpsVerb(verb)) { console.error(`device-oat ops: "${verb}" is not allowed. Allowed: ${opsVerbs.join(", ")}`); return 126; }
  const who = process.env["SUDO_USER"] ?? "unknown"; const from = process.env["SSH_CLIENT"]?.split(" ")[0] ?? "no ssh client";
  const line = `${who} ran "ops ${verb}" from ${from}`;
  spawnSync("logger", ["-t", "device-oat-ops", line]);                                  // journald: the audit trail on the machine
  await sendNotice(paths, "OPS ACTION", `${line}.\n\nOnly the commands in /etc/sudoers.d/device-oat can be run this way; the result follows in its own mail where the action sends one.`);   // and one mail per action
  return runVerb(paths, verb, runSoak, runRelease);
};

const runVerb = async (paths: Paths, verb: OpsVerb, runSoak: () => Promise<number>, runRelease: () => Promise<number>): Promise<number> => {
  switch (verb) {
    case "self-update-check": return selfUpdateCommand(paths, "check");
    case "self-update-now": {   // the owner adopts each box himself: an operator verb does not update a box nobody adopted (a root `device-oat self-update --now` still can)
      if (readAdoption(paths) === null) { console.log("REFUSED: this machine is not adopted. Run `ops adopt-manual` (or adopt-auto) first, then self-update-now."); return EXIT_NOT_ADOPTED; }
      return selfUpdateCommand(paths, "now");
    }
    case "adopt-manual": return adoptCommand(paths, "manual");
    case "adopt-auto": return adoptCommand(paths, "auto");
    case "unadopt": return adoptCommand(paths, "none");
    case "apt-upgrade": return aptUpgradeCommand(paths);
    case "soak-now": return runSoak();
    case "release": { const busy = lockBusy(paths); if (busy !== null) { console.log(`not now: ${busy}. release ends the device-oat screen and is for a finished machine`); return EXIT_NOT_NOW; } return runRelease(); }
    case "restart-otelcol": return spawnSync("/usr/bin/systemctl", ["restart", "device-oat-otelcol.service"]).status ?? 1;
    default: return assertNever(verb, "OpsVerb");
  }
};
