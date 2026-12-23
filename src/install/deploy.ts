/** `device-oat install` / `uninstall` as data: a list of steps that is the same on any Linux with sshd and systemd (spec 031 FR-002). Nothing here touches the machine; src/commands/install.ts runs the steps. */
import { ACCOUNT, BIN, HOME, sudoersText } from "../update/sudoers.ts";
import { OSQUERYD, OTELCOL, otelcolConfig, PGDBP, tools, type Tool } from "./tools.ts";

export type Step =
  | { readonly tag: "account"; readonly name: string }
  | { readonly tag: "dir"; readonly path: string; readonly mode: number }
  | { readonly tag: "binary"; readonly to: string }
  | { readonly tag: "sudoers"; readonly path: string; readonly text: string }
  | { readonly tag: "linger"; readonly name: string }
  | { readonly tag: "unit"; readonly path: string; readonly text: string; readonly enable: boolean }
  | { readonly tag: "packages"; readonly names: readonly string[] }
  | { readonly tag: "tool"; readonly tool: Tool }
  | { readonly tag: "pgdbp"; readonly to: string }
  | { readonly tag: "file"; readonly path: string; readonly text: string; readonly mode: number; readonly keep: boolean };

export const SUDOERS_PATH: string = "/etc/sudoers.d/device-oat";
export const CONFIG_DIR: string = `${HOME}/.config/device-oat`;
export const STATE_DIR: string = `${HOME}/.local/state/device-oat`;
export const UNIT_DIR: string = `${HOME}/.config/systemd/user`;
/** Test tools the triage commands drive; installed with whatever package manager the distribution has. */
export const TOOL_PACKAGES: readonly string[] = ["memtester", "stress-ng", "fio", "smartmontools", "nvme-cli", "lm-sensors"];

const unit = (description: string, exec: string, env: readonly string[] = []): string => ["[Unit]", `Description=device-oat: ${description}`, "", "[Service]", ...env, `ExecStart=${exec}`, "Restart=always", "RestartSec=10", "", "[Install]", "WantedBy=default.target", ""].join("\n");

export const PGDBP_ENV: string = `${CONFIG_DIR}/pgdbp.env`;
export const OTELCOL_CONFIG: string = `${CONFIG_DIR}/otelcol.yaml`;
export const PGDBP_PORT = 5433;

const oneshot = (description: string, exec: string): string => ["[Unit]", `Description=device-oat: ${description}`, "", "[Service]", "Type=oneshot", `ExecStart=${exec}`, ""].join("\n");
const timer = (description: string, calendar: string): string => ["[Unit]", `Description=device-oat: ${description}`, "", "[Timer]", `OnCalendar=${calendar}`, "RandomizedDelaySec=1h", "Persistent=true", "", "[Install]", "WantedBy=timers.target", ""].join("\n");

/** The user units. They run as the account, never as root. Services stay up; each timer starts its oneshot service. */
export const units = (): readonly { readonly name: string; readonly text: string; readonly enable: boolean }[] => [
  { name: "device-oat-otelcol.service", text: unit("OpenTelemetry collector (local, durable)", `${OTELCOL} --config=${OTELCOL_CONFIG}`), enable: true },
  { name: "device-oat-pgdbp.service", text: unit("device-query: this device over the PostgreSQL wire protocol", `${PGDBP} serve --port ${PGDBP_PORT} --osqueryi ${OSQUERYD} --osqueryi-arg -S`, [`EnvironmentFile=${PGDBP_ENV}`]), enable: true },
  { name: "device-oat-login-watch.service", text: unit("mail every login", `${BIN} login-watch`), enable: true },
  { name: "device-oat-weekly.service", text: oneshot("the moderate read-only check", `${BIN} weekly`), enable: false },
  { name: "device-oat-weekly.timer", text: timer("weekly check", "weekly"), enable: true },
  { name: "device-oat-comply.service", text: oneshot("compliance evidence", `${BIN} comply`), enable: false },
  { name: "device-oat-comply.timer", text: timer("daily compliance evidence", "daily"), enable: true },
];

/** Every step of an install, in order, for a binary whose sha256 is `sha256`. Running it twice changes nothing. */
export const installPlan = (sha256: string, password: string): readonly Step[] => [
  { tag: "packages", names: TOOL_PACKAGES },
  { tag: "account", name: ACCOUNT },
  ...[CONFIG_DIR, STATE_DIR, `${STATE_DIR}/runs`, `${STATE_DIR}/reports`, `${STATE_DIR}/otel`, `${HOME}/.local/bin`, `${HOME}/.local/opt`, UNIT_DIR].map((path): Step => ({ tag: "dir", path, mode: 0o700 })),
  { tag: "binary", to: BIN },
  ...tools().map((tool): Step => ({ tag: "tool", tool })),
  { tag: "pgdbp", to: PGDBP },
  { tag: "file", path: `${CONFIG_DIR}/installed`, text: "installed\n", mode: 0o644, keep: false },
  { tag: "file", path: OTELCOL_CONFIG, text: otelcolConfig(STATE_DIR), mode: 0o600, keep: false },
  { tag: "file", path: PGDBP_ENV, text: `DEVICE_PGDBP_PASSWORD=${password}\nDEVICE_PGDBP_USER=device\n`, mode: 0o600, keep: true },
  { tag: "sudoers", path: SUDOERS_PATH, text: sudoersText(sha256) },
  { tag: "linger", name: ACCOUNT },
  ...units().map((u): Step => ({ tag: "unit", path: `${UNIT_DIR}/${u.name}`, text: u.text, enable: u.enable })),
];

/** What uninstall removes: the units, sudoers file and account with everything under its home. */
export const uninstallPlan = (): readonly string[] => [`${UNIT_DIR}/*`, SUDOERS_PATH, HOME, `account ${ACCOUNT}`];
