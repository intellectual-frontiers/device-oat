import type { Spec } from "../schema.ts";

/** Requirement ids of spec 019. The spec must have exactly these. */
export type Spec019Requirements =
  | "019-FR-001"
  | "019-FR-002";

export const spec019: Spec<Spec019Requirements> = {
  number: "019",
  slug: "live-ssh",
  title: "Remote view while the stick runs (RETIRED by spec 031)",
  ownersWords: [
    { date: "2026-12-21", words: "As soon as the stick starts can we have SSHd so that it's remotely accessible? We need you to be able to see servers as quickly as possible." },
  ],
  blocks: [
    { kind: "paragraph", text: "RETIRED by spec 031 (owner, 2026-12-22): device-oat assumes an installed operating system, so there is no stick. This text stays as the record." },
  ],
  requirements: {
    "019-FR-001": { text: "when `device-oat/watch.pub` is on the stick, the live system starts sshd at once with the account `s-device-oat`: key login only, no password, no shell, forced to read-only views (`installer-log`, `status`)." },
    "019-FR-002": { text: "the screen (network wait and install start) and the INSTALL STARTED mail state the address and the exact `ssh` command. Without a watch key they say that remote view is not available." },
  },
};
