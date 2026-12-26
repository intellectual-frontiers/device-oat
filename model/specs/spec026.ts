import type { Spec } from "../schema.ts";

/** Requirement ids of spec 026. The spec must have exactly these. PLAN ONLY: nothing is built yet. */
export type Spec026Requirements =
  | "026-FR-001"
  | "026-FR-002"
  | "026-FR-003"
  | "026-FR-004"
  | "026-FR-005"
  | "026-FR-006"
  | "026-FR-007";

export const spec026: Spec<Spec026Requirements> = {
  number: "026",
  slug: "operational-portfolio",
  title: "Operational portfolio principles: SNMP and osquery as the core agents, OpenTelemetry as the format (PLAN, not built)",
  ownersWords: [
    { date: "2026-12-22", words: "imagine that `device-oat` is no longer a fleet-specific capability but a widely acceptable operational portfolio utility which has these very opinionated views:\n\n* SNMP, open networking protocolos and osQuery are a core capability in all operating systems which can safely and securely install traditional \"agents\" (software running on a device). SNMP and osQuery form the basis of all operating system forensics, diagnostics and compliance evidence possible and then what they cannot do is done by widely acceptable other software that can be placed onto servers.\n* OpenTelemetry is our format for storing and presenting metrics, logs, and traces across any software components other than network protocols.\n* osQuery ATCs provide data like `otel_*` for OpenTelemetry and `device_ops_*` and `device_oat_*` for anything required.\n* When an OpenTelemetry server is available in the network, local OTEL is propagated to it.\n* OSCAL and NIST / ISO compliance controls evidence capture is built into the above but all reporting simply uses osQuery native or osQuery with device ATCs to gather whatever it needs at the time of reporting while evidence is continuously captured.\n\nWe are creating an open _operational portfolio_ setup, installation, maintenance, compliance, etc. infrastructure and related tasks." },
    { date: "2026-12-22", words: "we want an open source-core, opinionated SQL-first approach to make forensics, diagnostics, compliance evidence, operations, etc. well understood so that any customers that use a similar approach would have their own servers, software, etc. that we could query and operate with our fleet operations command center in the future." },
  ],
  blocks: [
  ],
  requirements: {
    "026-FR-001": { text: "device-ops is a general operational-portfolio utility, not a fleet tool: no organisation's host names, domains or sender addresses are compiled in; the OTLP forward target, mail relay, sender identity and release URL come from configuration (the config directory) and default to nothing or to the public project. Today `DEFAULT_FORWARD` (monitor.fcr.erga.fyi) and the sender address (s-device-ops@erga.fyi) are compiled in and must move to configuration." },
    "026-FR-002": { text: "SNMP and osquery are the two core agents on every device: osquery as today, plus an SNMP agent (net-snmp, read-only SNMPv3 with an authenticated and encrypted user, no v1/v2c community, bound to the management network), installed OS-wide; open network protocols are used for what they cover and other widely used software only for what SNMP and osquery cannot see." },
    "026-FR-003": { text: "OpenTelemetry is the single format for metrics, logs and traces of every software component other than network protocols; the local collector stores everything on the machine and, when an OpenTelemetry server is reachable on the network (configured or discovered), propagates it there with a last-success metric and a queue." },
    "026-FR-004": { text: "osquery ATC tables use three prefixes: `otel_*` (OpenTelemetry data), `device_ops_*` (updates, ops actions, logins, releases) and `device_*` (runs, findings, components, emails, flight recorder, controls, snapshots, evidence); the state of operational readiness is `op_readiness` and `op_readiness_attention`." },
    "026-FR-005": { text: "OSCAL and NIST SP 800-53 / ISO 27001 evidence is captured continuously into OpenTelemetry (hash-chained), and every report is produced at report time by querying osquery natively or through the device ATC tables, never from a separate reporting store." },
    "026-FR-006": { text: "The core is open source and SQL-first: forensics, diagnostics, compliance evidence and operations are exposed as rows through osquery, under the same three table prefixes (`otel_*`, `device_ops_*`, `device_*`) on every device, so any customer who follows the convention has servers and software that a future fleet operations command center can query and operate with the same SQL. The table names and columns are a public, versioned contract (changes need a decision)." },
    "026-FR-007": { text: "The README explains osquery, the ATC tables, OpenTelemetry (local collector and propagation to a server), SNMP, and the OSCAL / NIST SP 800-53 / ISO 27001 evidence flow, with diagrams, and says plainly which parts are built and which are planned." },
  },
};
