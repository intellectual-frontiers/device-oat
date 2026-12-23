/** `device-ops install`, `ensure` and `uninstall` as data: lists of steps that are the same on any Linux with sshd and systemd (spec 031). Nothing here touches the machine; src/commands/install.ts runs the steps. */
import { ACCOUNT, BIN, HOME, OAT_BIN, sudoersText } from "../update/sudoers.ts";
import { otelcolConfig, PGDBP, PGDBP_VERSION_FILE, QUERY_DIR, releaseAsset, tools, type Found, type Tool } from "./tools.ts";
import { compareVersions } from "../update/manifest.ts";

export type Step =
  | { readonly tag: "account"; readonly name: string }
  | { readonly tag: "dir"; readonly path: string; readonly mode: number; readonly owner: "account" | "root" }
  | { readonly tag: "binary"; readonly to: string }
  | { readonly tag: "sudoers"; readonly path: string; readonly text: string }
  | { readonly tag: "linger"; readonly name: string }
  | { readonly tag: "unit"; readonly path: string; readonly text: string; readonly enable: boolean }
  | { readonly tag: "packages"; readonly names: readonly string[] }
  | { readonly tag: "tool"; readonly tool: Tool }
  | { readonly tag: "asset"; readonly asset: string; readonly to: string; readonly owner: "account" | "root" }
  | { readonly tag: "file"; readonly path: string; readonly text: string; readonly mode: number; readonly keep: boolean; readonly owner: "account" | "root" };

export const SUDOERS_PATH: string = "/etc/sudoers.d/device-ops";
export const CONFIG_DIR: string = `${HOME}/.config/device-ops`;
export const STATE_DIR: string = `${HOME}/.local/state/device-ops`;
export const UNIT_DIR: string = `${HOME}/.config/systemd/user`;
export const PGDBP_ENV: string = `${CONFIG_DIR}/pgdbp.env`;
export const OTELCOL_CONFIG: string = `${CONFIG_DIR}/otelcol.yaml`;
export const PGDBP_PORT = 5433;
/** Test tools the triage commands drive; installed with whatever package manager the distribution has. */
export const TOOL_PACKAGES: readonly string[] = ["memtester", "stress-ng", "fio", "smartmontools", "nvme-cli", "lm-sensors"];

const unit = (description: string, exec: string, env: readonly string[] = []): string => ["[Unit]", `Description=device-ops: ${description}`, "", "[Service]", ...env, `ExecStart=${exec}`, "Restart=always", "RestartSec=10", "", "[Install]", "WantedBy=default.target", ""].join("\n");
const oneshot = (description: string, exec: string): string => ["[Unit]", `Description=device-ops: ${description}`, "", "[Service]", "Type=oneshot", `ExecStart=${exec}`, ""].join("\n");
const timer = (description: string, calendar: string): string => ["[Unit]", `Description=device-ops: ${description}`, "", "[Timer]", `OnCalendar=${calendar}`, "RandomizedDelaySec=1h", "Persistent=true", "", "[Install]", "WantedBy=timers.target", ""].join("\n");

/** The user units, written with the paths that discovery found. They run as the account, never as root. Services stay up; each timer starts its oneshot service. */
export const units = (found: Found): readonly { readonly name: string; readonly text: string; readonly enable: boolean }[] => [
  { name: "device-ops-otelcol.service", text: unit("OpenTelemetry collector (local, durable)", `${found["otelcol-contrib"] ?? ""} --config=${OTELCOL_CONFIG}`), enable: true },
  { name: "device-ops-pgdbp.service", text: unit("device-query: this device over the PostgreSQL wire protocol", `${PGDBP} serve --port ${PGDBP_PORT} --osqueryi ${found["osquery"] ?? ""} --osqueryi-arg -S`, [`EnvironmentFile=${PGDBP_ENV}`]), enable: true },
  { name: "device-ops-login-watch.service", text: unit("mail every login", `${BIN} login-watch`), enable: true },
  { name: "device-ops-weekly.service", text: oneshot("the moderate read-only acceptance check", `${OAT_BIN} weekly`), enable: false },
  { name: "device-ops-weekly.timer", text: timer("weekly acceptance check", "weekly"), enable: true },
  { name: "device-ops-comply.service", text: oneshot("compliance evidence", `${OAT_BIN} comply`), enable: false },
  { name: "device-ops-comply.timer", text: timer("daily compliance evidence", "daily"), enable: true },
];

/** The account, its directories, this binary, the sudo rules and lingering. Running it twice changes nothing. */
export const installPlan = (sha256: string): readonly Step[] => [
  { tag: "packages", names: TOOL_PACKAGES },
  { tag: "account", name: ACCOUNT },
  ...[CONFIG_DIR, STATE_DIR, `${STATE_DIR}/runs`, `${STATE_DIR}/reports`, `${STATE_DIR}/otel`, `${HOME}/.local/bin`, UNIT_DIR].map((path): Step => ({ tag: "dir", path, mode: 0o700, owner: "account" })),
  { tag: "binary", to: BIN },
  { tag: "sudoers", path: SUDOERS_PATH, text: sudoersText(sha256) },
  { tag: "linger", name: ACCOUNT },
];

// @satisfies 031-FR-010
/** What `ensure` installs, given what it found: a program that is already on the machine is left alone, a missing one is installed in the way the distribution installs software, device-query is installed or upgraded to this release, and so is device-oat. `version` is the release of this binary; `queryVersion` and `oatVersion` are the installed ones, or null. */
export const ensureInstallSteps = (found: Found, version: string, queryVersion: string | null, oatVersion: string | null): readonly Step[] => {
  const steps: Step[] = [];
  for (const t of tools()) if (found[t.name] === null || found[t.name] === undefined) steps.push({ tag: "tool", tool: t });
  if (queryVersion === null || compareVersions(queryVersion, version) < 0) {
    steps.push({ tag: "dir", path: `${QUERY_DIR}/bin`, mode: 0o755, owner: "root" });
    steps.push({ tag: "asset", asset: releaseAsset("device-pgdbp", version), to: PGDBP, owner: "root" });
    steps.push({ tag: "file", path: PGDBP_VERSION_FILE, text: `${version}\n`, mode: 0o644, keep: false, owner: "root" });
  }
  if (oatVersion === null || compareVersions(oatVersion, version) < 0) steps.push({ tag: "asset", asset: releaseAsset("device-oat", version), to: OAT_BIN, owner: "account" });
  return steps;
};

/** The configuration and units for the programs in use at the paths in `used` (found before, or where the install put them). */
export const ensureConfigSteps = (used: Found, password: string): readonly Step[] => [
  { tag: "file", path: `${CONFIG_DIR}/installed`, text: "installed\n", mode: 0o644, keep: false, owner: "account" },
  { tag: "file", path: OTELCOL_CONFIG, text: otelcolConfig(STATE_DIR), mode: 0o600, keep: false, owner: "account" },
  { tag: "file", path: PGDBP_ENV, text: `DEVICE_PGDBP_PASSWORD=${password}\nDEVICE_PGDBP_USER=device\n`, mode: 0o600, keep: true, owner: "account" },
  ...units(used).map((u): Step => ({ tag: "unit", path: `${UNIT_DIR}/${u.name}`, text: u.text, enable: u.enable })),
];

/** What uninstall removes from the account: the units, sudoers file, the account and its home. Programs installed device-wide by `ensure` stay, since other things may use them. */
export const uninstallPlan = (): readonly string[] => [`${UNIT_DIR}/*`, SUDOERS_PATH, HOME, `account ${ACCOUNT}`];
