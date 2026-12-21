import type { Spec } from "../schema.ts";

export const spec007: Spec<never> = {
  number: "007",
  slug: "top-screen",
  title: "Live screen (`device-oat top`) and weekly check",
  ownersWords: [],
  blocks: [
    { kind: "paragraph", text: "Owner (2026-12-20): btop-inspired visuals that work on the console and over SSH; show emails sent and make OpenTelemetry visibly work; screenshots in the README; a weekly moderate test by cron that reports by email." },
    {
      kind: "bullets",
      items: [
        "Pure renderer (Snapshot + terminal facts -> lines), tested at 60x24 to 132x43 in ascii, vt and full glyph sets; every line exactly as wide as the terminal; ascii output has no non-ASCII bytes.",
        "Glyph choice: non-UTF-8 locale or dumb terminal -> ASCII; TERM=linux -> box and block characters only; otherwise full. NO_COLOR respected. Piped -> one plain frame.",
        "Data feed shared with `status --json`: run state, ledger (findings, emails), sensors, sysfs, journal, and the collector's Prometheus endpoint. The OPENTELEMETRY panel states live / no new data / NOT RECEIVING; CPU load and temperature graphs use the scraped OTel values when available.",
        "Console: `device-oat-top.service` owns tty1 (kiosk, restarts always); firstboot logs to /var/device-oat/firstboot.log. The READY phase shows the large remove-the-stick instructions.",
        "Weekly: `/etc/cron.weekly/device-oat` runs `device-oat weekly` (moderate depth, read-only, no poweroff, skips active runs). The mail key stays on the machine (root 0600) for it.",
      ],
    },
  ],
  requirements: {
  },
};
