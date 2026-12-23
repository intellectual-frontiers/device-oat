/** The programs `device-oat install` puts in the home of the account: where each comes from, by which sha256 it is accepted, and which file of it is the program. Versions and digests are the pins of model/pins.ts. */
import { pins } from "../../model/pins.ts";
import { HOME } from "../update/sudoers.ts";
import { VERSION } from "../version.ts";

export interface Tool {
  readonly name: string;
  readonly url: string;
  readonly sha256: string;
  readonly dir: string;                                  // where the archive is unpacked
  readonly entry: string;                                // the program, relative to `dir`
  readonly link: string | null;                          // a name in ~/.local/bin that points at it
}

export const RELEASE_REPO = "intellectual-frontiers/device-oat";
export const OPT: string = `${HOME}/.local/opt`;
export const BIN_DIR: string = `${HOME}/.local/bin`;

const pinned = (name: string): { readonly version: string; readonly sha256: string } => {
  const p = pins.find((x) => x.name === name);
  if (p === undefined || p.sha256 === null) throw new Error(`model/pins.ts has no sha256 for ${name}`);
  return { version: p.version, sha256: p.sha256 };
};

/** The third-party programs: downloaded from their own releases and refused when the sha256 differs. */
export const tools = (): readonly Tool[] => {
  const osq = pinned("osquery"), col = pinned("otelcol-contrib"), tui = pinned("otel-tui");
  return [
    { name: "osquery", url: `https://github.com/osquery/osquery/releases/download/${osq.version}/osquery-${osq.version}_1.linux_x86_64.tar.gz`, sha256: osq.sha256, dir: `${OPT}/osquery`, entry: "opt/osquery/bin/osqueryd", link: null },
    { name: "otelcol-contrib", url: `https://github.com/open-telemetry/opentelemetry-collector-releases/releases/download/v${col.version}/otelcol-contrib_${col.version}_linux_amd64.tar.gz`, sha256: col.sha256, dir: `${OPT}/otelcol`, entry: "otelcol-contrib", link: null },
    { name: "otel-tui", url: `https://github.com/ymtdzzz/otel-tui/releases/download/v${tui.version}/otel-tui_Linux_x86_64.tar.gz`, sha256: tui.sha256, dir: `${OPT}/otel-tui`, entry: "otel-tui", link: null },
  ];
};

export const OSQUERYD: string = `${OPT}/osquery/opt/osquery/bin/osqueryd`;
export const OTELCOL: string = `${OPT}/otelcol/otelcol-contrib`;
export const OTEL_TUI_BIN: string = `${OPT}/otel-tui/otel-tui`;
export const PGDBP: string = `${BIN_DIR}/device-pgdbp`;

/** `device-pgdbp` (the binary of `device-query`) is a file of the same GitHub release as this binary. */
export const pgdbpAsset = (version: string = VERSION): { readonly name: string; readonly releaseUrl: string } => ({
  name: `device-pgdbp-${version}-linux-x64`,
  releaseUrl: `https://api.github.com/repos/${RELEASE_REPO}/releases/tags/v${version}`,
});

/** The collector configuration: everything is local and durable under the account's state directory; nothing leaves the machine unless `forward.ts` says so. */
export const otelcolConfig = (stateDir: string): string => `# device-oat collector: receives OTLP from the controller, stores everything durably on disk, serves Prometheus on 127.0.0.1:9464.
receivers:
  otlp:
    protocols:
      http: { endpoint: 127.0.0.1:4318 }
      grpc: { endpoint: 127.0.0.1:4317 }
  hostmetrics:
    collection_interval: 30s
    scrapers: { cpu: {}, memory: {}, load: {}, filesystem: {}, disk: {}, network: {}, paging: {} }
  journald:
    dmesg: true
    priority: info
extensions:
  file_storage:
    directory: ${stateDir}/otel/state
    create_directory: true
    fsync: true
processors:
  batch: { timeout: 1s }
  resourcedetection: { detectors: [system], system: { hostname_sources: [os] } }
exporters:
  file/logs:    { path: ${stateDir}/otel/logs.jsonl,    rotation: { max_megabytes: 50, max_backups: 10 } }
  file/metrics: { path: ${stateDir}/otel/metrics.jsonl, rotation: { max_megabytes: 50, max_backups: 10 } }
  file/traces:  { path: ${stateDir}/otel/traces.jsonl,  rotation: { max_megabytes: 50, max_backups: 10 } }
  prometheus:   { endpoint: 127.0.0.1:9464, metric_expiration: 1h }
service:
  extensions: [file_storage]
  pipelines:
    logs:    { receivers: [otlp, journald], processors: [resourcedetection, batch], exporters: [file/logs] }
    metrics: { receivers: [otlp, hostmetrics], processors: [resourcedetection, batch], exporters: [file/metrics, prometheus] }
    traces:  { receivers: [otlp], processors: [resourcedetection, batch], exporters: [file/traces] }
`;
