/** `device-ops install`, `ensure` and `uninstall` as data: lists of steps that are the same on any Linux with sshd and systemd (spec 031). Nothing here touches the machine; src/commands/install.ts runs the steps. */
import { ACCOUNT, BIN, HOME, ROOT_BIN, sudoersText } from "../update/sudoers.ts";
import atc from "./osquery-atc.json";
import compliancePack from "./compliance-pack.json";
import { otelcolConfig, PGDBP, PGDBP_VERSION_FILE, QUERY_DIR, releaseAsset, tools, type Found, type Tool } from "./tools.ts";
import { compareVersions } from "../update/manifest.ts";

export type Step =
  | { readonly tag: "account"; readonly name: string }
  | { readonly tag: "dir"; readonly path: string; readonly mode: number; readonly owner: "account" | "root" }
  | { readonly tag: "binary"; readonly to: string }
  | { readonly tag: "rootbinary"; readonly to: string }
  | { readonly tag: "sudoers"; readonly path: string; readonly text: string }
  | { readonly tag: "linger"; readonly name: string }
  | { readonly tag: "unit"; readonly path: string; readonly text: string; readonly enable: boolean }
  | { readonly tag: "packages"; readonly names: readonly string[] }
  | { readonly tag: "group"; readonly user: string; readonly group: string }
  | { readonly tag: "service"; readonly unit: string }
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
export const TOOL_PACKAGES: readonly string[] = ["memtester", "stress-ng", "stressapptest", "fio", "smartmontools", "nvme-cli", "hdparm", "lm-sensors", "dmidecode", "pciutils", "usbutils", "ethtool", "lshw", "rasdaemon", "efibootmgr"];

const unit = (description: string, exec: string, env: readonly string[] = []): string => ["[Unit]", `Description=device-ops: ${description}`, "", "[Service]", ...env, `ExecStart=${exec}`, "Restart=always", "RestartSec=10", "", "[Install]", "WantedBy=default.target", ""].join("\n");
const oneshot = (description: string, exec: string): string => ["[Unit]", `Description=device-ops: ${description}`, "", "[Service]", "Type=oneshot", `ExecStart=${exec}`, ""].join("\n");
const timer = (description: string, calendar: string): string => ["[Unit]", `Description=device-ops: ${description}`, "", "[Timer]", `OnCalendar=${calendar}`, "RandomizedDelaySec=1h", "Persistent=true", "", "[Install]", "WantedBy=timers.target", ""].join("\n");

/** The user units, written with the paths that discovery found. They run as the account, never as root. Services stay up; each timer starts its oneshot service. */
export const units = (found: Found, collector: "system" | "user"): readonly { readonly name: string; readonly text: string; readonly enable: boolean }[] => [
  ...(collector === "user" ? [{ name: "device-ops-otelcol.service", text: unit("OpenTelemetry collector (local, durable)", `${found["otelcol-contrib"] ?? ""} --config=${OTELCOL_CONFIG}`), enable: true }] : []),
  { name: "device-ops-pgdbp.service", text: unit("device-query: this device over the PostgreSQL wire protocol", `${PGDBP} serve --secrets-file ${PGDBP_ENV} --port ${PGDBP_PORT} --osqueryi ${found["osquery"] ?? ""} --osqueryi-arg -S`, []), enable: true },
  { name: "device-ops-login-watch.service", text: unit("mail every login", `${BIN} login-watch`), enable: true },
  { name: "device-ops-weekly.service", text: oneshot("the moderate read-only acceptance check", `${BIN} oat weekly`), enable: false },
  { name: "device-ops-weekly.timer", text: timer("weekly acceptance check", "weekly"), enable: true },
  { name: "device-ops-comply.service", text: oneshot("compliance evidence", `${BIN} oat comply`), enable: false },
  { name: "device-ops-comply.timer", text: timer("daily compliance evidence", "daily"), enable: true },
];

/** The account, its directories, this binary, the sudo rules and lingering. Running it twice changes nothing. */
export const installPlan = (sha256: string): readonly Step[] => [
  { tag: "packages", names: TOOL_PACKAGES },
  { tag: "account", name: ACCOUNT },
  ...[CONFIG_DIR, STATE_DIR, `${STATE_DIR}/runs`, `${STATE_DIR}/reports`, `${STATE_DIR}/otel`, `${HOME}/.local/bin`, UNIT_DIR].map((path): Step => ({ tag: "dir", path, mode: 0o700, owner: "account" })),
  { tag: "binary", to: BIN },
  { tag: "rootbinary", to: ROOT_BIN },
  { tag: "sudoers", path: SUDOERS_PATH, text: sudoersText(sha256) },
  { tag: "linger", name: ACCOUNT },
];

// @satisfies 031-FR-010
/** What `ensure` installs, given what it found: a program that is already on the machine is left alone, a missing one is installed in the way the distribution installs software, device-query is installed or upgraded to this release `version` is the release of this binary; `queryVersion` and `oatVersion` are the installed ones, or null. */
export const ensureInstallSteps = (found: Found, version: string, queryVersion: string | null): readonly Step[] => {
  const steps: Step[] = [];
  for (const t of tools()) if (found[t.name] === null || found[t.name] === undefined) steps.push({ tag: "tool", tool: t });
  if (queryVersion === null || compareVersions(queryVersion, version) < 0) {
    steps.push({ tag: "dir", path: `${QUERY_DIR}/bin`, mode: 0o755, owner: "root" });
    steps.push({ tag: "asset", asset: releaseAsset("device-pgdbp", version), to: PGDBP, owner: "root" });
    steps.push({ tag: "file", path: PGDBP_VERSION_FILE, text: `${version}\n`, mode: 0o644, keep: false, owner: "root" });
  }
  return steps;
};

export const COLLECTOR_SERVICE = "otelcol-contrib.service";
export const COLLECTOR_CONFIG = "/etc/otelcol-contrib/config.yaml";
export const COLLECTOR_DROPIN = "/etc/systemd/system/otelcol-contrib.service.d/device-ops.conf";
export const COLLECTOR_STATE = "/var/lib/otelcol-contrib";
export const OSQUERY_FRAGMENT = "/etc/osquery/osquery.conf.d/device-ops.conf";

/** The ledger tables of device-ops as osquery auto-table-construction, in a fragment that osquery merges with its own configuration. */
export const osqueryFragment = (ledger: string): string => `${JSON.stringify(atc, null, 2).replaceAll("@LEDGER@", ledger)}\n`;

/** A program that is not ours is used with its own defaults, and what is needed is applied as configuration: the collector the package installed keeps its own service, user and config path (our configuration replaces the file the package ships; a drop-in adds a umask the account can read through its group and the journal group), and osquery gets a fragment in its own `osquery.conf.d`. A collector that device-ops unpacked itself (no package) is ours, and runs as a user unit. */
export const ensureConfigSteps = (used: Found, password: string, collector: "system" | "user", elevatedPassword: string = ""): readonly Step[] => [
  { tag: "file", path: `${CONFIG_DIR}/installed`, text: "installed\n", mode: 0o644, keep: false, owner: "account" },
  ...(collector === "system" ? [
    { tag: "file", path: COLLECTOR_CONFIG, text: otelcolConfig(COLLECTOR_STATE), mode: 0o644, keep: false, owner: "root" },
    { tag: "file", path: COLLECTOR_DROPIN, text: ["[Service]", "UMask=0027", "SupplementaryGroups=systemd-journal", "StateDirectory=otelcol-contrib", "StateDirectoryMode=0750", ""].join("\n"), mode: 0o644, keep: false, owner: "root" },
    { tag: "group", user: ACCOUNT, group: "otelcol-contrib" },
    { tag: "service", unit: COLLECTOR_SERVICE },
  ] satisfies readonly Step[] : [{ tag: "file", path: OTELCOL_CONFIG, text: otelcolConfig(STATE_DIR), mode: 0o600, keep: false, owner: "account" } satisfies Step]),
  { tag: "dir", path: "/opt/device-ops", mode: 0o755, owner: "root" },
  { tag: "file", path: "/opt/device-ops/osquery-compliance.pack.json", text: `${JSON.stringify(compliancePack, null, 2)}\n`, mode: 0o644, keep: false, owner: "root" },
  { tag: "file", path: OSQUERY_FRAGMENT, text: osqueryFragment(`${STATE_DIR}/ledger.db`), mode: 0o644, keep: false, owner: "root" },
  { tag: "file", path: PGDBP_ENV, text: `DEVICE_PGDBP_PASSWORD=${password}\nDEVICE_PGDBP_USER=device\n${elevatedPassword === "" ? "" : `DEVICE_PGDBP_ELEVATED_PASSWORD=${elevatedPassword}\nDEVICE_PGDBP_ELEVATED_USER=device_admin\n`}DEVICE_PGDBP_HOST=127.0.0.1\n`, mode: 0o600, keep: true, owner: "account" },
  { tag: "file", path: `${HOME}/.config/device-ops/mail.conf`, text: "# Who gets the mail of this machine. It is handed to the machine's own sendmail; relaying is that program's configuration.\n# MAIL_TO=operations@your-domain\n# MAIL_FROM=device-ops@this-host\n# MAIL_SUBJECT_PREFIX=[Device OAT]\n", mode: 0o600, keep: true, owner: "account" },
  ...units(used, collector).map((u): Step => ({ tag: "unit", path: `${UNIT_DIR}/${u.name}`, text: u.text, enable: u.enable })),
];

/** What uninstall removes from the account: the units, sudoers file, the account and its home. Programs installed device-wide by `ensure` stay, since other things may use them. */
export const uninstallPlan = (): readonly string[] => [`${UNIT_DIR}/*`, SUDOERS_PATH, HOME, `account ${ACCOUNT}`];
