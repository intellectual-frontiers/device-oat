import type { Spec } from "../schema.ts";

/** Requirement ids of spec 018. The spec must have exactly these. */
export type Spec018Requirements =
  | "018-FR-001"
  | "018-FR-002";

export const spec018: Spec<Spec018Requirements> = {
  number: "018",
  slug: "network-gate",
  title: "Network gate",
  ownersWords: [
    { date: "2026-12-21", words: "Without a proper network reaching the Internet the stick should pause and tell to test network until it's there." },
  ],
  blocks: [
  ],
  requirements: {
    "018-FR-001": { text: "the installer plans, erases and installs nothing until an address, a gateway, DNS, the Debian mirror and the mail service all answer." },
    "018-FR-002": { text: "while waiting, the screen shows each of those five checks as OK or MISSING, the elapsed seconds, and what to do; it re-tests every 3 seconds and continues by itself. Typing OFFLINE overrides the gate (no updates, mails wait in the outbox)." },
  },
};
