/** Where device-ops and device-ops oat live on a device. DEVICE_OAT_ROOT re-roots everything (used by tests and chroots). */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { account } from "./account.ts";

export interface Paths {
  readonly etc: string;     // configuration: device-ops.json, mail.conf, otelcol.yaml (the account's .config/device-ops)
  readonly opt: string;     // binaries and downloaded tools (the account's .local: bin/, opt/)
  readonly var: string;     // state: runs/, otel/, reports/, log/
  readonly runs: string;
  readonly otel: string;
  readonly collected: string;   // where the system collector service writes its files, when the collector is a package
  readonly reports: string;
  readonly mailConf: string;
  readonly config: string;
}

export const ACCOUNT_HOME: string = account.home.slice(1);

/** Everything lives in the home of the one account (spec 029 FR-004): configuration in `.config`, state in `.local/state`, binaries in `.local/bin`, downloaded tools in `.local/opt`. */
export const pathsFor = (root: string): Paths => {
  const home = join(root, ACCOUNT_HOME);
  const etc = join(home, ".config/device-ops");
  const v = join(home, ".local/state/device-ops");
  return {
    etc, opt: join(home, ".local"), var: v,
    runs: join(v, "runs"), otel: join(v, "otel"), collected: join(root, "var/lib/otelcol-contrib/otel"), reports: join(v, "reports"),
    mailConf: join(etc, "mail.conf"), config: join(etc, "device-ops.json"),
  };
};

/** Where the collector's files are: the package's own state directory when its service runs, else the account's. */
export const collectedDir = (p: Paths): string => (existsSync(p.collected) ? p.collected : p.otel);

// @satisfies 001-FR-008
export const defaultPaths = (): Paths => pathsFor(process.env["DEVICE_OAT_ROOT"] ?? "/");
