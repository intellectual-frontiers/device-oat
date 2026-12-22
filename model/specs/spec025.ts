import type { Spec } from "../schema.ts";

/** Requirement ids of spec 025. The spec must have exactly these. PLAN ONLY: nothing is built yet. */
export type Spec025Requirements =
  | "025-FR-001"
  | "025-FR-002"
  | "025-FR-003"
  | "025-FR-004"
  | "025-FR-005"
  | "025-FR-006"
  | "025-FR-007"
  | "025-FR-008"
  | "025-FR-009";

export const spec025: Spec<Spec025Requirements> = {
  number: "025",
  slug: "single-binary-xdg",
  title: "One binary from public GitHub Releases, installed in s-device-ops' XDG directories (PLAN, not built)",
  ownersWords: [
    { date: "2026-12-22", words: "all this should be $XDG now too:\n\n> Root-owned state: /etc/device-oat (mail.conf and config), /var/device-oat and /var/lib/fcr-forensics (ledger, outbox, reports, evidence, markers, test lock).\n\nAlso there's no such thing as \"fcr-forensics\" it's just \"forensics\" because it's general purpose." },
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
    "025-FR-007": { text: "DECIDED BY THE OWNER (2026-12-22): ALL device-oat state is XDG too, not only the binary: configuration and mail.conf in $XDG_CONFIG_HOME/device-oat, the ledger, outbox, reports, evidence, forensics records, markers and the test lock in $XDG_STATE_HOME/device-oat (data that is not state, such as downloaded releases, in $XDG_DATA_HOME/device-oat), all under the s-device-ops account; nothing of device-oat remains in /etc/device-oat, /var/device-oat or /var/lib. The old locations become symlinks during migration and are then removed. The systemd units and cron entries name the XDG paths; selfcheck verifies both the binary and the state layer." },
    "025-FR-008": { text: "permissions that follow from FR-007: s-device-ops owns the directories; files that root services create there are given group device-oat and mode 0640 (0750 for directories) so s-device-oat can read evidence, ledger and logs but never write; mail.conf and any file holding a secret are mode 0600, readable by root and s-device-ops only, never by s-device-oat; a root service never follows a symlink out of these directories. Because s-device-ops is effectively root (FR-004), s-device-ops can read and change everything here, including mail.conf; this is accepted." },
    "025-FR-009": { text: "the name is plain \"forensics\", not \"fcr-forensics\": the directory is $XDG_STATE_HOME/device-oat/forensics, the units are device-oat-heartbeat, device-oat-bootledger and device-oat-cleanstop, and every file, mail, document and test uses the general-purpose name; existing evidence under /var/lib/fcr-forensics is moved during migration." },
  },
};
