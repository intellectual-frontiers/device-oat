import type { Spec } from "../schema.ts";

export const spec014: Spec<never> = {
  number: "014",
  slug: "forensics",
  title: "Forensic logging on the installed machine",
  ownersWords: [],
  blocks: [
    { kind: "paragraph", text: "Owner (2026-12-21): every Linux host logs what it does so an agent can tell a power loss from a hang or a commanded shutdown; OTel-shaped, local first, forwarded when a collector answers; also SOC 2 evidence." },
    {
      kind: "bullets",
      items: [
        "TypeScript module `src/forensics` (taken in from the fleet forensics work, Bun Shell, typed; was a shell copy): persistent journald (fsync 1 s), 10 s heartbeat, boot ledger (clean-stop / unclean-idle = power loss likely / unclean-busy = hang or overheat / panic-or-oops via pstore), clean-stop marker, opt-in auditd and netconsole. `device-oat forensics check|apply|status|ledger|beats`. The installer runs `apply` in the chroot and enables the units explicitly (systemd is not running there).",
        "Not taken from the fleet module: the watchdog (device-oat sets 60 s itself), a second collector config, and the second account `s-forensics` (the existing `s-device-oat` allow-list gets `forensics`, `device-oat forensics status|ledger|beats`).",
        "Files live in `/var/lib/fcr-forensics/*.jsonl`. TODO: add them to the device-oat collector's filelog receiver and to `device-oat bundle`; auditd (F10) stays opt-in.",
      ],
    },
  ],
  requirements: {
  },
};
