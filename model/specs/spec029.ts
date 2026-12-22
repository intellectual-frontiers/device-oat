import type { Spec } from "../schema.ts";

/** Requirement ids of spec 029. The spec must have exactly these. */
export type Spec029Requirements =
  | "029-FR-001"
  | "029-FR-002"
  | "029-FR-003"
  | "029-FR-004"
  | "029-FR-005"
  | "029-FR-006"
  | "029-FR-007";

export const spec029: Spec<Spec029Requirements> = {
  number: "029",
  slug: "configuration-and-footprint",
  title: "device-oat: typed configuration, one account, everything under its home",
  ownersWords: [
    { date: "2026-12-22", words: "for `osqueryx` don't pollute more `/etc/` `/var` and stuff, just use what `osquery` already creates.\n\nfor `device-ops` CLI and `s-device-ops` work don't pollute anything outside of the `s-device-ops` username so that anyone who wants to eliminate `s-device-ops` can easily uninstall just by deleting /home/s-device-ops." },
    { date: "2026-12-22", words: "Pin the hash (owner's tap on the decision card, 2026-12-22): the device-ops binary's sha256 is pinned in the sudoers line, and self-update is a root verb that rewrites the pin." },
  ],
  blocks: [
    { kind: "paragraph", text: "Configuration is typed TypeScript in the home of the one account `s-device-oat`; everything the product owns lives in that home, so deleting it removes the product. The sudo list is closed and pinned by hash." },
    { kind: "paragraph", text: "Main risk: a `.ts` config is code, so root never loads it (FR-002); the binary the sudo verbs run sits in a directory its owner can write, so sudo pins its hash (FR-007)." },
  ],
  requirements: {
    "029-FR-001": { text: "Configuration is typed TypeScript in the XDG config directory of the account `s-device-oat`: `~/.config/device-oat/<X>.ts`, one file per concern: `mail.ts` (relay host, port, sender, recipients), `forward.ts` (the OpenTelemetry server address, or none), `adoption.ts` (update policy and the update source pin), `boundaries.ts` (named networks and their login CIDRs, spec 027), `identity.ts` (organizations, people, devices and boundaries, many to many, read by `device-pgdbp`, spec 030). Each file is `export default` of a value whose type comes from the binary (`device-oat config types` writes a `device-oat.d.ts` beside the files so an editor checks them). Nothing in the program text is a default for an organisation: no relay, no forward address, no sender, no recipient (spec 026 FR-001)." },
    "029-FR-002": { text: "Loading is safe by construction, because a `.ts` file is code. Root never imports it: `device-oat config apply`, run as `s-device-oat`, imports each file in a child process with no extra privileges, takes its default export as data, decodes it with the typed decoder (unknown keys, wrong types and any key named like a secret are errors) and writes one validated JSON snapshot. Services read only that snapshot." },
    "029-FR-003": { text: "When no file exists the value is \"not configured\", never an organisation's address. No `mail.ts` means mail goes to the outbox only and `device-oat status` says `mail: not configured`; no `forward.ts` means no forwarding; no `adoption.ts` means no self-update (an available release is only reported)." },
    "029-FR-004": { text: "Footprint: everything device-oat owns lives under `/home/s-device-oat`, so that deleting that home removes the product. The home holds the binary (`~/.local/bin/device-oat`), configuration (`~/.config/device-oat/*.ts`), state and the ledger (`~/.local/state/device-oat`), adoption records, and every service and timer as a user-level systemd unit (`~/.config/systemd/user/`, enabled with lingering) that reaches root only through sudo verbs. The login watch runs as the account in the `systemd-journal` group, not as root." },
    "029-FR-005": { text: "What cannot be in the home, and nothing else is outside it: the account itself (`/etc/passwd`, `/etc/group`); one sudoers file `/etc/sudoers.d/device-oat` with the closed list of verbs; and the lingering flag `/var/lib/systemd/linger/s-device-oat` that lets user timers run without a login." },
    "029-FR-006": { text: "Clean uninstall: one verb, `device-oat uninstall`, run as root, removes exactly the FR-005 items and the home, and prints each thing it removed. Deleting the home alone leaves the account and an inert sudoers file, which is why the verb exists." },
    "029-FR-007": { text: "Every sudoers line that runs the binary names its sha256 (`sha256:<digest> /home/s-device-oat/.local/bin/device-oat ...`), so a binary replaced by its owner is refused by sudo instead of running as root. `self-update` is a root verb: it runs the current, pinned binary as root, downloads the release, checks GitHub's published digest, runs the new file's selfcheck, installs it, rewrites the digest in `/etc/sudoers.d/device-oat` (validated with `visudo -cf` first, the old file kept for rollback) and keeps the probation and rollback of spec 024. A rollback restores the old binary and the old pin together. `device-oat status` shows the pinned and the actual digest; a mismatch is a finding and a mail." },
  },
};
