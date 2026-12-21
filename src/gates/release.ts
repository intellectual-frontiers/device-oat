/** The release gate (owner, 2026-12-21): an image is published only after check is green, the Hyper-V run passed and its sha256 is recorded. */
import type { Machine } from "./machine.ts";
import { plainMachine, type Row } from "./plain.ts";

export type ReleaseState = "building" | "checked" | "vm-tested" | "hashed" | "published" | "abandoned";
export type ReleaseEvent = "check-green" | "check-red" | "source-changed" | "vm-run-passed" | "vm-run-failed" | "hash-recorded" | "publish" | "abandon";

export const releaseRows: readonly Row<ReleaseState, ReleaseEvent>[] = [
  { from: "building", event: "check-green", to: "checked" },
  { from: "building", event: "check-red", to: "building" },
  { from: "building", event: "abandon", to: "abandoned" },
  { from: "checked", event: "source-changed", to: "building" },
  { from: "checked", event: "vm-run-passed", to: "vm-tested" },
  { from: "checked", event: "vm-run-failed", to: "building" },
  { from: "checked", event: "abandon", to: "abandoned" },
  { from: "vm-tested", event: "source-changed", to: "building" },
  { from: "vm-tested", event: "hash-recorded", to: "hashed" },
  { from: "vm-tested", event: "abandon", to: "abandoned" },
  { from: "hashed", event: "source-changed", to: "building" },
  { from: "hashed", event: "publish", to: "published" },
  { from: "hashed", event: "abandon", to: "abandoned" },
];

export const releaseMachine = (rows: readonly Row<ReleaseState, ReleaseEvent>[] = releaseRows): Machine<{ readonly kind: ReleaseState }, { readonly kind: ReleaseEvent }> =>
  plainMachine<ReleaseState, ReleaseEvent>({
    name: "release",
    initial: "building",
    states: ["building", "checked", "vm-tested", "hashed", "published", "abandoned"],
    events: ["check-green", "check-red", "source-changed", "vm-run-passed", "vm-run-failed", "hash-recorded", "publish", "abandon"],
    terminal: ["published", "abandoned"],
    rows,
    transitionInvariants: [
      { id: "R1", words: "publishing happens only from hashed, by publish", holds: (f, e, t) => t.kind !== "published" || (f.kind === "hashed" && e.kind === "publish") },
      { id: "R2", words: "a changed source always sends the release back to building", holds: (_f, e, t) => e.kind !== "source-changed" || t.kind === "building" },
      { id: "R3", words: "a failed check or Hyper-V run never advances the release", holds: (f, e, t) => (e.kind !== "check-red" && e.kind !== "vm-run-failed") || (t.kind === "building" && (f.kind === "building" || f.kind === "checked")) },
    ],
    unreachable: [
      { id: "R4", words: "no publication without a green check", without: ["check-green"], unreachable: ["checked", "vm-tested", "hashed", "published"] },
      { id: "R5", words: "no publication without a passed Hyper-V run", without: ["vm-run-passed"], unreachable: ["vm-tested", "hashed", "published"] },
      { id: "R6", words: "no publication without a recorded sha256", without: ["hash-recorded"], unreachable: ["hashed", "published"] },
    ],
  });
