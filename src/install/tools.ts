/** The programs `device-ops ensure` makes sure of: where each is looked for, where it comes from when it is missing, and by which sha256 it is accepted. Versions and digests are the pins of model/pins.ts. */
import { pins } from "../../model/pins.ts";
import { VERSION } from "../version.ts";

/** A third-party program in a release archive, installed device-wide only when none is found on the machine. */
export interface Tool {
  readonly name: string;
  readonly candidates: readonly string[];                // where an existing one is looked for, in order
  readonly url: string;
  readonly sha256: string;
  readonly dir: string;                                  // where the archive is unpacked
  readonly strip: number;                                // leading path parts removed from the archive's names
  readonly entry: string;                                // the program once unpacked
}

export const RELEASE_REPO = "intellectual-frontiers/device-ops";
export const QUERY_DIR = "/opt/device-query";
export const PGDBP: string = `${QUERY_DIR}/bin/device-pgdbp`;
export const PGDBP_VERSION_FILE: string = `${QUERY_DIR}/VERSION`;

const pinned = (name: string): { readonly version: string; readonly sha256: string } => {
  const p = pins.find((x) => x.name === name);
  if (p === undefined || p.sha256 === null) throw new Error(`model/pins.ts has no sha256 for ${name}`);
  return { version: p.version, sha256: p.sha256 };
};

export const tools = (): readonly Tool[] => {
  const osq = pinned("osquery"), col = pinned("otelcol-contrib"), tui = pinned("otel-tui");
  return [
    { name: "osquery", candidates: ["/opt/osquery/bin/osqueryd", "/usr/bin/osqueryd", "/usr/local/bin/osqueryd"], url: `https://github.com/osquery/osquery/releases/download/${osq.version}/osquery-${osq.version}_1.linux_x86_64.tar.gz`, sha256: osq.sha256, dir: "/opt/osquery", strip: 2, entry: "/opt/osquery/bin/osqueryd" },
    { name: "otelcol-contrib", candidates: ["/opt/otelcol/otelcol-contrib", "/usr/bin/otelcol-contrib", "/usr/local/bin/otelcol-contrib"], url: `https://github.com/open-telemetry/opentelemetry-collector-releases/releases/download/v${col.version}/otelcol-contrib_${col.version}_linux_amd64.tar.gz`, sha256: col.sha256, dir: "/opt/otelcol", strip: 0, entry: "/opt/otelcol/otelcol-contrib" },
    { name: "otel-tui", candidates: ["/opt/otel-tui/otel-tui", "/usr/local/bin/otel-tui"], url: `https://github.com/ymtdzzz/otel-tui/releases/download/v${tui.version}/otel-tui_Linux_x86_64.tar.gz`, sha256: tui.sha256, dir: "/opt/otel-tui", strip: 0, entry: "/opt/otel-tui/otel-tui" },
  ];
};

/** What discovery found on this machine: the path of each program, or null. */
export type Found = Readonly<Record<string, string | null>>;

/** The programs of one release, as assets of the same GitHub release as this binary. */
export const releaseAsset = (program: "device-pgdbp" | "device-oat", version: string = VERSION): string => `${program}-${version}-linux-x64`;
export const releaseUrl = (version: string = VERSION): string => `https://api.github.com/repos/${RELEASE_REPO}/releases/tags/v${version}`;

/** The collector configuration: everything is local and durable under the account's state directory; nothing leaves the machine unless `forward.ts` says so. */
export const otelcolConfig = (stateDir: string): string => `# device-ops collector: receives OTLP from the controller, stores everything durably on disk, serves Prometheus on 127.0.0.1:9464.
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
