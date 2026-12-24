import type { Spec } from "../schema.ts";

/** Requirement ids of spec 030. The spec must have exactly these. */
export type Spec030Requirements =
  | "030-FR-001"
  | "030-FR-002"
  | "030-FR-003"
  | "030-FR-004"
  | "030-FR-005"
  | "030-FR-006"
  | "030-FR-007";

export const spec030: Spec<Spec030Requirements> = {
  number: "030",
  slug: "device-query",
  title: "device-query: one device through PostgreSQL",
  ownersWords: [
    { date: "2026-12-22", words: "learn everything you can from `agora` repo about `pgDBP` and create a new repo called `device-query` with a CLI named `device-pgdbp` which is basically a PostgreSQL database projection on top of device data starting with osquery `device-pgdbp serve` command which surfaces a PostgreSQL database projection that uses osQuery as the primary schema `osquery` and proxies every query in that schema to the underlying `osqueryi`. Then, for everything that's needed for forensics, diagnostics, NIST and ISO OSCAL compliance, and so on, it uses osQuery ATC for simple static content or the pgDBP functionality for all other underlying querying required to operate and maintain a modern device through a PostgreSQL wire protocol instead of using `osqueryi` via SSH.\n\nAlso, we're going to rename`device-oat` repo to `device-ops` and make sure the CLI is named `device-ops` and the service accounts are either `s-device-ops` and `s-device-oat` or if you can do everything with one service account just use `s-device-ops`.\n\nshow me a plan and remove `osqueryx` since it should no longer be needed." },
    { date: "2026-12-22", words: "include `device-query` as another top-level agora capability/library and publish a binary release in one of our public GitHub repos (decide later)." },
    { date: "2026-12-22", words: "proceed and whatever can be generalized and put into `device-query` from `device-oat` repo make that happen, too. `device-query` also needs NIST/ISO compliance \"boundary\" and other organizational or identity data available via SQL. each device could belong to multiple boundaries and be used by multiple organizations so be sure to make it available many-to-many relationships" },
    { date: "2026-12-24", words: "yes read lib/device-query and make the code changes" },
  ],
  blocks: [
    { kind: "paragraph", text: "One PostgreSQL service per device. It proxies osqueryi, adds relations that osquery does not have, and serves them to any client that speaks PostgreSQL, with no SSH session." },
    { kind: "paragraph", text: "Main risks: the service gives statement text to a root osqueryi, so the refusals live in one tested function (`planOf`) and the sudo verb is pinned by hash; an expensive osquery table (`file`, `hash`, `process_events`) can be asked by any client, so the service has a time limit and a row limit for each statement." },
  ],
  requirements: {
    "030-FR-001": { text: "No second executable stands between osquery and a client. The service `device-pgdbp` of the library `device-query` is the only thing that adds tables to what osquery has, as relations. Nothing of it is installed under `/etc`, `/var` or `/opt` beyond osquery's own files." },
    "030-FR-002": { text: "A device is operated through the PostgreSQL wire protocol, with `device-pgdbp serve` of the library `device-query` (agora repository, `lib/device-query`, Decision D168): the schema `osquery` proxies every statement to the device's own `osqueryi`; the schemas `identity` and `compliance` give organizations, people, devices and the NIST SP 800-53, NIST SP 800-171, ISO/IEC 27001 and CMMC boundaries as many to many relations (a device in many boundaries and used by many organizations); the schemas for the ledger, diagnostics and forensics are served by the same library. `device-query` serves one device and holds nothing about fleets (dec-58)." },
    "030-FR-003": { text: "Static content is stock osquery ATC and nothing of ours: a fragment in the osquery configuration directory (`/etc/osquery/osquery.conf.d/device-ops.conf`) whose `auto_table_construction` exposes the ledger of device-oat in place (spec 031 FR-010). Everything that is computed, joined across schemas, parameterised or limited to a role is a relation of `device-query`, not an ATC table." },    "030-FR-004": { text: "`device-pgdbp serve` runs as a user-level unit of `s-device-ops` (spec 029 FR-004), bound to 127.0.0.1 unless the configuration names an address, with the password from the environment of the unit. It reads root-only osquery tables through one sudo verb, pinned by sha256 (spec 029 FR-007), that runs `osqueryi --csv` on one statement the service has already refused unless it is a single SELECT, WITH or VALUES that names no table that acts beyond the device. Remote access is by an SSH tunnel to that port, or, where the owner opens it, by the network address with TLS." },
    "030-FR-005": { text: "One account, `s-device-ops` (spec 031 FR-003), runs the service. The read-only boundary is a role of the PostgreSQL service: every session is read only, except that the role `operator` may insert job requests (spec 031 FR-006)." },
    "030-FR-006": { text: "Identity is data the owner writes, never read from the device and never kept in a repository: the typed file `~/.config/device-ops/identity.ts` (spec 029 FR-001) names the organizations, people, devices, boundaries (with framework and impact) and the links between them. `device-query` decodes it, refuses a link to what the file does not hold and a key that names a secret, and serves it as the schemas `identity` and `compliance`." },
    "030-FR-007": { text: "What osqueryd scheduled is data of the device too: `ensure` writes the pack `device-ops-changes` (differential queries every five minutes for accounts, login keys, listening ports, kernel modules and sudo rules, logged as added and removed), a pack of installed software for each package manager osquery has a table for (deb, rpm, pacman, each chosen by its own discovery query), and starts `device-pgdbp` with `--results-log /var/log/osquery/osqueryd.results.log`, so that the elevated role reads the rows as `results.scheduled` (device-query spec 0004)." },
  },
};
