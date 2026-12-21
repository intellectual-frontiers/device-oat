/** Where device-oat lives on a device. DEVICE_OAT_ROOT re-roots everything (used by tests and chroots). */
import { join } from "node:path";

export interface Paths {
  readonly etc: string;     // configuration: device-oat.json, mail.conf, otelcol.yaml
  readonly opt: string;     // code and binaries: bin/, lib/, share/
  readonly var: string;     // state: runs/, otel/, reports/, log/
  readonly runs: string;
  readonly otel: string;
  readonly reports: string;
  readonly mailConf: string;
  readonly config: string;
}

export const pathsFor = (root: string): Paths => {
  const etc = join(root, "etc/device-oat");
  const v = join(root, "var/device-oat");
  return {
    etc, opt: join(root, "opt/device-oat"), var: v,
    runs: join(v, "runs"), otel: join(v, "otel"), reports: join(v, "reports"),
    mailConf: join(etc, "mail.conf"), config: join(etc, "device-oat.json"),
  };
};

// @satisfies 001-FR-008
export const defaultPaths = (): Paths => pathsFor(process.env["DEVICE_OAT_ROOT"] ?? "/");
