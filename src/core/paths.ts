/** Where device-ops and device-oat live on a device. DEVICE_OAT_ROOT re-roots everything (used by tests and chroots). */
import { join } from "node:path";

export interface Paths {
  readonly etc: string;     // configuration: device-oat.json, mail.conf, otelcol.yaml (the account's .config/device-ops)
  readonly opt: string;     // binaries and downloaded tools (the account's .local: bin/, opt/)
  readonly var: string;     // state: runs/, otel/, reports/, log/
  readonly runs: string;
  readonly otel: string;
  readonly reports: string;
  readonly mailConf: string;
  readonly config: string;
}

export const ACCOUNT_HOME = "home/s-device-ops";

/** Everything lives in the home of the one account (spec 029 FR-004): configuration in `.config`, state in `.local/state`, binaries in `.local/bin`, downloaded tools in `.local/opt`. */
export const pathsFor = (root: string): Paths => {
  const home = join(root, ACCOUNT_HOME);
  const etc = join(home, ".config/device-ops");
  const v = join(home, ".local/state/device-ops");
  return {
    etc, opt: join(home, ".local"), var: v,
    runs: join(v, "runs"), otel: join(v, "otel"), reports: join(v, "reports"),
    mailConf: join(etc, "mail.conf"), config: join(etc, "device-oat.json"),
  };
};

// @satisfies 001-FR-008
export const defaultPaths = (): Paths => pathsFor(process.env["DEVICE_OAT_ROOT"] ?? "/");
