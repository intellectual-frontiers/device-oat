/** The programs `device-ops ensure` makes sure of: where each is looked for and which release it comes from when it is missing. Nothing is pinned: a missing program is installed at its latest release, and GitHub's published digest of each file is the check. */
import { VERSION } from "../version.ts";

/** A third-party program that is not part of the distribution. When none is found on the machine it is installed in the way that distribution installs software: its own package (.deb or .rpm, put where that package puts it), or, with no package manager of that kind, its plain archive in the default place for it. */
export interface Tool {
  readonly name: string;
  readonly candidates: readonly string[];                // where an existing one is looked for, in order; the first is where its package puts it
  readonly repo: string;                                 // the GitHub repository whose latest release holds it
  readonly deb: RegExp | null;                           // the name of its .deb, .rpm and archive among the release's assets
  readonly rpm: RegExp | null;
  readonly tar: RegExp;
  readonly dir: string;                                  // the archive is unpacked into `dir`, dropping `strip` leading folders
  readonly strip: number;
  readonly entry: string;                                // the program once the archive is unpacked
  readonly autoUpdate: boolean;                          // `device-ops root upgrade-tools` moves it to the latest stable release of its repository
}

export const RELEASE_REPO = "intellectual-frontiers/device-ops";
export const QUERY_DIR = "/opt/device-query";
export const PGDBP: string = `${QUERY_DIR}/bin/device-pgdbp`;
export const PGDBP_VERSION_FILE: string = `${QUERY_DIR}/VERSION`;

export const tools = (): readonly Tool[] => [
  {
    name: "osquery", candidates: ["/opt/osquery/bin/osqueryd", "/usr/bin/osqueryd", "/usr/local/bin/osqueryd"], repo: "osquery/osquery",
    deb: /^osquery_[\d.]+-1\.linux_amd64\.deb$/, rpm: /^osquery-[\d.]+-1\.linux\.x86_64\.rpm$/, tar: /^osquery-[\d.]+_1\.linux_x86_64\.tar\.gz$/,
    dir: "/opt/osquery", strip: 2, entry: "/opt/osquery/bin/osqueryd", autoUpdate: true,
  },
  {
    name: "otelcol-contrib", candidates: ["/usr/bin/otelcol-contrib", "/usr/local/bin/otelcol-contrib", "/opt/otelcol/otelcol-contrib"], repo: "open-telemetry/opentelemetry-collector-releases",
    deb: /^otelcol-contrib_[\d.]+_linux_amd64\.deb$/, rpm: /^otelcol-contrib_[\d.]+_linux_amd64\.rpm$/, tar: /^otelcol-contrib_[\d.]+_linux_amd64\.tar\.gz$/,
    dir: "/usr/local/bin", strip: 0, entry: "/usr/local/bin/otelcol-contrib", autoUpdate: false,
  },
  {
    name: "otel-tui", candidates: ["/usr/local/bin/otel-tui", "/usr/bin/otel-tui"], repo: "ymtdzzz/otel-tui", deb: null, rpm: null,
    tar: /^otel-tui_Linux_x86_64\.tar\.gz$/, dir: "/usr/local/bin", strip: 0, entry: "/usr/local/bin/otel-tui", autoUpdate: false,
  },
];

/** What discovery found on this machine: the path of each program, or null. */
export type Found = Readonly<Record<string, string | null>>;

/** The programs of one release, as assets of the same GitHub release as this binary. */
export const releaseAsset = (program: "device-pgdbp", version: string = VERSION): string => `${program}-${version}-linux-x64`;
export const releaseUrl = (version: string = VERSION): string => `https://api.github.com/repos/${RELEASE_REPO}/releases/tags/v${version}`;
/** The latest release of a repository, as the GitHub API describes it. */
export const latestUrl = (repo: string): string => `https://api.github.com/repos/${repo}/releases/latest`;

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
