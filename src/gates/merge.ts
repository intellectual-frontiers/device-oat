/** The merge gate (owner, 2026-12-21): a push to main happens only after `bun run check` is green. */
import type { Machine } from "./machine.ts";
import { plainMachine, type Row } from "./plain.ts";

export type MergeState = "editing" | "checked" | "pushed" | "abandoned";
export type MergeEvent = "edit" | "check-green" | "check-red" | "push" | "abandon";

export const mergeRows: readonly Row<MergeState, MergeEvent>[] = [
  { from: "editing", event: "edit", to: "editing" },
  { from: "editing", event: "check-green", to: "checked" },
  { from: "editing", event: "check-red", to: "editing" },
  { from: "editing", event: "abandon", to: "abandoned" },
  { from: "checked", event: "edit", to: "editing" },
  { from: "checked", event: "push", to: "pushed" },
  { from: "checked", event: "abandon", to: "abandoned" },
];

export const mergeMachine = (rows: readonly Row<MergeState, MergeEvent>[] = mergeRows): Machine<{ readonly kind: MergeState }, { readonly kind: MergeEvent }> =>
  plainMachine<MergeState, MergeEvent>({
    name: "merge",
    initial: "editing",
    states: ["editing", "checked", "pushed", "abandoned"],
    events: ["edit", "check-green", "check-red", "push", "abandon"],
    terminal: ["pushed", "abandoned"],
    rows,
    transitionInvariants: [
      { id: "M1", words: "a push happens only from checked", holds: (f, e, t) => t.kind !== "pushed" || (f.kind === "checked" && e.kind === "push") },
      { id: "M2", words: "any edit after a green check sends the change back to editing", holds: (_f, e, t) => e.kind !== "edit" || t.kind === "editing" },
    ],
    unreachable: [{ id: "M3", words: "no push without a green check", without: ["check-green"], unreachable: ["checked", "pushed"] }],
  });
