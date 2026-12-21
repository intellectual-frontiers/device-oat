import type { Expectation } from "./schema.ts";
import { pins } from "./pins.ts";

const pin = (name: string): string => pins.find((p) => p.name === name)?.version ?? "unpinned";

/** What the records say a live device looks like. Every line cites its source; nothing here is a guess. */
export const expectations: readonly Expectation[] = [
  { id: "exp-etc", words: "configuration lives in /etc/device-oat", source: "art-permanent", applies: "installed", observe: { kind: "path-type", path: "/etc/device-oat", expect: "dir" } },
  { id: "exp-opt", words: "code and binaries live in /opt/device-oat", source: "art-permanent", applies: "always", observe: { kind: "path-type", path: "/opt/device-oat", expect: "dir" } },
  { id: "exp-var", words: "state lives in /var/device-oat", source: "art-permanent", applies: "installed", observe: { kind: "path-type", path: "/var/device-oat", expect: "dir" } },
  { id: "exp-mail-conf-mode", words: "the mail key file, when present, is mode 0600", source: "art-no-secrets", applies: "installed", observe: { kind: "file-mode", path: "/etc/device-oat/mail.conf", mode: 0o600, presence: "optional" } },
  { id: "exp-unit-ssh", words: "ssh is running", source: "src/commands/acceptance-vm.ts services running", applies: "installed", observe: { kind: "unit-active", unit: "ssh" } },
  { id: "exp-unit-otelcol", words: "the OpenTelemetry collector is running", source: "src/commands/acceptance-vm.ts services running", applies: "installed", observe: { kind: "unit-active", unit: "device-oat-otelcol" } },
  { id: "exp-unit-osqueryd", words: "osqueryd is running", source: "src/commands/acceptance-vm.ts services running", applies: "installed", observe: { kind: "unit-active", unit: "device-oat-osqueryd" } },
  { id: "exp-unit-nftables", words: "the firewall is running", source: "src/commands/acceptance-vm.ts services running", applies: "installed", observe: { kind: "unit-active", unit: "nftables" } },
  { id: "exp-unit-cron", words: "cron is running", source: "src/commands/acceptance-vm.ts services running", applies: "installed", observe: { kind: "unit-active", unit: "cron" } },
  { id: "exp-pin-otelcol", words: "the collector is the pinned version", source: "model/pins.ts", applies: "installed", observe: { kind: "command-contains", cmd: "/opt/device-oat/otelcol/otelcol-contrib", args: ["--version"], text: pin("otelcol-contrib") } },
  { id: "exp-pin-osquery", words: "osquery is the pinned version", source: "model/pins.ts", applies: "installed", observe: { kind: "command-contains", cmd: "dpkg-query", args: ["-W", "-f=${Version}", "osquery"], text: pin("osquery") } },
];
