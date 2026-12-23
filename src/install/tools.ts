/** The programs `device-ops ensure` makes sure of: where each is looked for, where it comes from when it is missing, and by which sha256 it is accepted. Versions and digests are the pins of model/pins.ts. */
import { pins } from "../../model/pins.ts";
import { VERSION } from "../version.ts";

/** One downloadable file and the sha256 it is accepted by. */
export interface Artifact { readonly url: string; readonly sha256: string }

/** A third-party program that is not part of the distribution. When none is found on the machine it is installed in the way that distribution installs software: its own package (.deb or .rpm, put where that package puts it), or, with no package manager of that kind, the plain archive in the default place for such a program. */
export interface Tool {
  readonly name: string;
  readonly candidates: readonly string[];                // where an existing one is looked for, in order; the first is where its package puts it
  readonly deb: Artifact | null;
  readonly rpm: Artifact | null;
  readonly tar: Artifact & { readonly dir: string; readonly strip: number };   // the archive is unpacked into `dir`
  readonly entry: string;                                // the program once the archive is unpacked
  readonly stopPackagedService: string | null;           // a service the package starts that would clash with the units of device-ops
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
  const gh = "https://github.com";
  const osqBase = `${gh}/osquery/osquery/releases/download/${osq.version}`;
  const colBase = `${gh}/open-telemetry/opentelemetry-collector-releases/releases/download/v${col.version}`;
  return [
    {
      name: "osquery", candidates: ["/opt/osquery/bin/osqueryd", "/usr/bin/osqueryd", "/usr/local/bin/osqueryd"],
      deb: { url: `${osqBase}/osquery_${osq.version}-1.linux_amd64.deb`, sha256: osq.sha256 },
      rpm: { url: `${osqBase}/osquery-${osq.version}-1.linux.x86_64.rpm`, sha256: "e89e804878d922c6322bdd8fe4f61f1b40ebbcff904261434fbcfb2bc8fd0d1e" },
      tar: { url: `${osqBase}/osquery-${osq.version}_1.linux_x86_64.tar.gz`, sha256: "3b9583cc037a2c5a7405d567083398103256a42e0fcfd026a11cc7aef410c772", dir: "/opt/osquery", strip: 2 },
      entry: "/opt/osquery/bin/osqueryd", stopPackagedService: "osqueryd",
    },
    {
      name: "otelcol-contrib", candidates: ["/usr/bin/otelcol-contrib", "/usr/local/bin/otelcol-contrib", "/opt/otelcol/otelcol-contrib"],
      deb: { url: `${colBase}/otelcol-contrib_${col.version}_linux_amd64.deb`, sha256: col.sha256 },
      rpm: { url: `${colBase}/otelcol-contrib_${col.version}_linux_amd64.rpm`, sha256: "8007fbf9496915c8833646bf0bda75749e1fadfc4231a1d6d32d882701cf5a68" },
      tar: { url: `${colBase}/otelcol-contrib_${col.version}_linux_amd64.tar.gz`, sha256: "292ac0d698e80282ec3d848238ffd6976c3cb97c3c169dec955754efc2293e71", dir: "/usr/local/bin", strip: 0 },
      entry: "/usr/local/bin/otelcol-contrib", stopPackagedService: "otelcol-contrib",
    },
    {
      name: "otel-tui", candidates: ["/usr/local/bin/otel-tui", "/usr/bin/otel-tui"], deb: null, rpm: null,
      tar: { url: `${gh}/ymtdzzz/otel-tui/releases/download/v${tui.version}/otel-tui_Linux_x86_64.tar.gz`, sha256: tui.sha256, dir: "/usr/local/bin", strip: 0 },
      entry: "/usr/local/bin/otel-tui", stopPackagedService: null,
    },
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
