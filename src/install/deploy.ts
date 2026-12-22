/** `device-oat install` / `uninstall` as data: a list of steps that is the same on any Linux with sshd and systemd (spec 031 FR-002). Nothing here touches the machine; src/commands/install.ts runs the steps. */
import { ACCOUNT, BIN, HOME, sudoersText } from "../update/sudoers.ts";

export type Step =
  | { readonly tag: "account"; readonly name: string }
  | { readonly tag: "dir"; readonly path: string; readonly mode: number }
  | { readonly tag: "binary"; readonly to: string }
  | { readonly tag: "sudoers"; readonly path: string; readonly text: string }
  | { readonly tag: "linger"; readonly name: string }
  | { readonly tag: "unit"; readonly path: string; readonly text: string; readonly enable: boolean }
  | { readonly tag: "packages"; readonly names: readonly string[] };

export const SUDOERS_PATH: string = "/etc/sudoers.d/device-oat";
export const CONFIG_DIR: string = `${HOME}/.config/device-oat`;
export const STATE_DIR: string = `${HOME}/.local/state/device-oat`;
export const UNIT_DIR: string = `${HOME}/.config/systemd/user`;
/** Test tools the triage commands drive; installed with whatever package manager the distribution has. */
export const TOOL_PACKAGES: readonly string[] = ["memtester", "stress-ng", "fio", "smartmontools", "nvme-cli", "lm-sensors"];

const unit = (description: string, exec: string): string => ["[Unit]", `Description=device-oat: ${description}`, "", "[Service]", `ExecStart=${BIN} ${exec}`, "Restart=always", "RestartSec=10", "", "[Install]", "WantedBy=default.target", ""].join("\n");

/** The user units: the supervisor that runs job requests and the login watch. Both run as the account, never as root. */
export const units = (): readonly { readonly name: string; readonly text: string }[] => [
  { name: "device-oat-supervisor.service", text: unit("run the job requests that device-query appended", "supervise") },
  { name: "device-oat-login-watch.service", text: unit("mail every login", "login-watch") },
];

/** Every step of an install, in order, for a binary whose sha256 is `sha256`. Running it twice changes nothing. */
export const installPlan = (sha256: string): readonly Step[] => [
  { tag: "packages", names: TOOL_PACKAGES },
  { tag: "account", name: ACCOUNT },
  ...[CONFIG_DIR, STATE_DIR, `${STATE_DIR}/runs`, `${STATE_DIR}/reports`, `${HOME}/.local/bin`, UNIT_DIR].map((path): Step => ({ tag: "dir", path, mode: 0o700 })),
  { tag: "binary", to: BIN },
  { tag: "sudoers", path: SUDOERS_PATH, text: sudoersText(sha256) },
  { tag: "linger", name: ACCOUNT },
  ...units().map((u): Step => ({ tag: "unit", path: `${UNIT_DIR}/${u.name}`, text: u.text, enable: true })),
];

/** What uninstall removes: the units, sudoers file and account with everything under its home. */
export const uninstallPlan = (): readonly string[] => [`${UNIT_DIR}/*`, SUDOERS_PATH, HOME, `account ${ACCOUNT}`];
