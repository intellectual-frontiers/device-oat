import type { Spec } from "../schema.ts";

/** Requirement ids of spec 025. The spec must have exactly these. PLAN ONLY: nothing is built yet. */
export type Spec025Requirements =
  | "025-FR-001"
  | "025-FR-002"
  | "025-FR-003"
  | "025-FR-004"
  | "025-FR-005"
  | "025-FR-006"
  | "025-FR-007";

export const spec025: Spec<Spec025Requirements> = {
  number: "025",
  slug: "single-binary-xdg",
  title: "One binary from public GitHub Releases, installed in s-device-ops' XDG directories (PLAN, not built)",
  ownersWords: [
    { date: "2026-12-22", words: "we also need to turn `device-oat` (using Bun 1.5 feature of compiled executable) into a single-binary delivered using public GitHub releases and the installation should be done in the `s-device-ops` user with $XDG defaults for its files, locations, etc. the `s-device-oat` user uses that location.\n\nthe osQuery, OTEL, etc. is installed in OS locations for global use of course." },
  ],
  blocks: [
  ],
  requirements: {
    "025-FR-001": { text: "device-oat is one executable made by `bun build --compile`; a GitHub Actions job on a version tag builds it (linux-x64, arm64 later) with sha256sums and the manifest, and publishes them as assets of a public GitHub Release; the manifest is signed OFFLINE with the release key, which CI never holds (spec 024 verification applies unchanged)." },
    "025-FR-002": { text: "the installation belongs to the account s-device-ops and follows the XDG defaults: binary in ~/.local/bin/device-oat, configuration in $XDG_CONFIG_HOME/device-oat (~/.config), downloaded releases, the rollback copy and the update log in $XDG_DATA_HOME/device-oat (~/.local/share), state and cache in $XDG_STATE_HOME and $XDG_CACHE_HOME; one typed function resolves these paths, using the XDG variables when set and the defaults otherwise." },
    "025-FR-003": { text: "the look-only account s-device-oat uses that same location: s-device-ops' home is mode 0750 with group device-oat and s-device-oat is a member, so it can read and execute but never write." },
    "025-FR-004": { text: "DECIDED BY THE OWNER (card, 2026-12-22, 'Literal'): the root services (first-boot tests, scheduled soak and weekly runs, login-watch, the update timer) run the binary from s-device-ops' XDG location. RISK RECORDED: whoever can write that file runs code as root, so s-device-ops is effectively root and the scoped sudo of spec 024 is a guard against mistakes and a log, not a security boundary against a stolen ops key. The ops key is therefore the most valuable credential on the box: it is key-only, every ops login is mailed, and it is kept offline with the owner." },
    "025-FR-005": { text: "compensating control (proposed): each root service start compares the sha256 of the binary with the hash recorded by the last verified install (a root-owned record in /var/lib/device-oat written by `ops self-update`); on a mismatch it refuses to run and mails BINARY CHANGED OUTSIDE AN UPDATE. This detects tampering after the fact; it does not prevent it." },
    "025-FR-006": { text: "osquery, the OpenTelemetry collector and otel-tui stay in OS locations (/usr/bin, /etc/osquery, /etc/otelcol-contrib, systemd units) for global use, updated by `apt-upgrade` or pinned packages." },
    "025-FR-007": { text: "root-owned state stays where it is: the ledger, outbox, evidence and mail.conf remain in /var/lib/device-oat and /etc/device-oat; the old /opt/device-oat/bin/device-oat becomes a symlink to the XDG binary and the systemd units name the XDG path; selfcheck verifies both layers." },
  },
};
