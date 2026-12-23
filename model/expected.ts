import type { Expectation } from "./schema.ts";
import { pins } from "./pins.ts";

const pin = (name: string): string => pins.find((p) => p.name === name)?.version ?? "unpinned";

/** What the records say a live device looks like. Every line cites its source; nothing here is a guess. */
export const expectations: readonly Expectation[] = [
  { id: "exp-etc", words: "configuration lives in the home of s-device-ops", source: "art-permanent", applies: "installed", observe: { kind: "path-type", path: "/home/s-device-ops/.config/device-ops", expect: "dir" } },
  { id: "exp-opt", words: "binaries and downloaded programs live in the home of s-device-ops", source: "art-permanent", applies: "always", observe: { kind: "path-type", path: "/home/s-device-ops/.local/bin", expect: "dir" } },
  { id: "exp-var", words: "state lives in the home of s-device-ops", source: "art-permanent", applies: "installed", observe: { kind: "path-type", path: "/home/s-device-ops/.local/state/device-ops", expect: "dir" } },
  { id: "exp-mail-conf-mode", words: "the mail key file, when present, is mode 0600", source: "art-no-secrets", applies: "installed", observe: { kind: "file-mode", path: "/home/s-device-ops/.config/device-ops/mail.conf", mode: 0o600, presence: "optional" } },
  { id: "exp-unit-ssh", words: "ssh is running", source: "src/commands/acceptance-vm.ts services running", applies: "installed", observe: { kind: "unit-active", unit: "ssh" } },
  { id: "exp-unit-otelcol", words: "the OpenTelemetry collector is running", source: "src/install/deploy.ts", applies: "installed", observe: { kind: "command-contains", cmd: "systemctl", args: ["--machine=s-device-ops@.host", "--user", "show", "-p", "ActiveState", "device-oat-otelcol"], text: "ActiveState=active" } },
  { id: "exp-unit-pgdbp", words: "device-query is serving", source: "src/install/deploy.ts", applies: "installed", observe: { kind: "command-contains", cmd: "systemctl", args: ["--machine=s-device-ops@.host", "--user", "show", "-p", "ActiveState", "device-oat-pgdbp"], text: "ActiveState=active" } },
  { id: "exp-pin-otelcol", words: "the collector is the pinned version", source: "model/pins.ts", applies: "installed", observe: { kind: "command-contains", cmd: "/home/s-device-ops/.local/opt/otelcol/otelcol-contrib", args: ["--version"], text: pin("otelcol-contrib") } },
  { id: "exp-pin-osquery", words: "osquery is the pinned version", source: "model/pins.ts", applies: "installed", observe: { kind: "command-contains", cmd: "/home/s-device-ops/.local/opt/osquery/opt/osquery/bin/osqueryd", args: ["--version"], text: pin("osquery") } },
];
