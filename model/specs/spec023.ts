import type { Spec } from "../schema.ts";

/** Requirement ids of spec 023. The spec must have exactly these. */
export type Spec023Requirements =
  | "023-FR-001"
  | "023-FR-002"
  | "023-FR-003";

export const spec023: Spec<Spec023Requirements> = {
  number: "023",
  slug: "scheduled-jobs",
  title: "Scheduled jobs: full PATH, no silent failure",
  ownersWords: [
    { date: "2026-12-22", words: "the nightly soak crashed at 02:17:01Z with: Executable not found in $PATH: memtester (coordinator relay of the real-box finding; no owner words)" },
  ],
  blocks: [
  ],
  requirements: {
    "023-FR-001": { text: "device-oat adds the standard system directories (/usr/local/sbin, /usr/local/bin, /usr/sbin, /usr/bin, /sbin, /bin) to its own PATH at start, so cron, anacron and systemd, which start programs with a short PATH, find memtester, smartctl, nvme and dmidecode. A program that still cannot be started is a result (exit 127, written to its log), not a crash; memory and CPU tests then say not-run, never failed." },
    "023-FR-002": { text: "a scheduled run (night soak, weekly check) that throws is closed: its run is marked finished with verdict controller-error instead of staying running, the test lock is released, a night soak puts its marker back so the next night retries, and a FAILED mail is sent." },
    "023-FR-003": { text: "the VM acceptance run starts the binary with PATH=/usr/bin:/bin and checks that every installed tool is found (`device-ops oat tools`); unit tests cover the PATH rule, the failing-run closure and the missing-program result." },
  },
};
