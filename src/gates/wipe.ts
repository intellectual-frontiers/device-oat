/** The wipe gate of spec 010 (R2 to R4) as a state machine; `methods` is the length of the method chain tried on one disk. */
import { err, ok, type Result } from "../core/result.ts";
import { assertNever } from "../core/result.ts";
import type { Machine } from "./machine.ts";
import { wipeEventKinds, wipeKinds, wipeRules, wipeTerminal, type Target } from "./wipe-rules.ts";

export type WipeState =
  | { readonly kind: "idle" }
  | { readonly kind: "listed" }
  | { readonly kind: "awaiting-erase-word" }
  | { readonly kind: "refused-no-console" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "erasing"; readonly method: number }
  | { readonly kind: "verifying"; readonly method: number }
  | { readonly kind: "certified" }
  | { readonly kind: "failed" };

export type WipeEvent =
  | { readonly kind: "boot-wipe-mode" }
  | { readonly kind: "disks-listed-with-console" }
  | { readonly kind: "disks-listed-without-console" }
  | { readonly kind: "typed-erase" }
  | { readonly kind: "typed-other" }
  | { readonly kind: "silence-90s" }
  | { readonly kind: "erase-finished" }
  | { readonly kind: "erase-unsupported-or-failed" }
  | { readonly kind: "verified-zero" }
  | { readonly kind: "verified-nonzero" };

const next = (method: number, methods: number): WipeState => (method + 1 < methods ? { kind: "erasing", method: method + 1 } : { kind: "failed" });

const target = (t: Target, s: WipeState, methods: number): WipeState => {
  switch (t.kind) {
    case "plain": return { kind: t.state };
    case "erasing-first-method": return { kind: "erasing", method: 0 };
    case "verifying-same-method": return { kind: "verifying", method: s.kind === "erasing" ? s.method : 0 };
    case "erasing-next-method-or-failed": return next(s.kind === "erasing" || s.kind === "verifying" ? s.method : 0, methods);
    default: return assertNever(t, "wipe target");
  }
};

export const wipeMachine = (methods: number): Machine<WipeState, WipeEvent> => {
  const step = (s: WipeState, e: WipeEvent): Result<WipeState, string> => {
    const rule = wipeRules.find((r) => r.from === s.kind && r.event === e.kind);
    return rule === undefined ? err(`${e.kind} is not allowed in ${s.kind}`) : ok(target(rule.to, s, methods));
  };
  return {
    name: `wipe(methods=${methods})`,
    initial: { kind: "idle" },
    events: wipeEventKinds.map((kind): WipeEvent => ({ kind })),
    stateKinds: wipeKinds,
    step,
    isTerminal: (s) => wipeTerminal.includes(s.kind),
    stateInvariants: [
      { id: "W1", words: "the method index is inside the chain", holds: (s) => (s.kind === "erasing" || s.kind === "verifying" ? s.method >= 0 && s.method < methods : true) },
    ],
    transitionInvariants: [
      { id: "W2", words: "a disk is certified only by a verified-zero read-back (R4)", holds: (_f, e, t) => t.kind !== "certified" || e.kind === "verified-zero" },
      { id: "W3", words: "failure only when the last method was tried (R3, R4)", holds: (f, _e, t) => t.kind !== "failed" || ((f.kind === "erasing" || f.kind === "verifying") && f.method === methods - 1) },
      { id: "W4", words: "a non-zero read-back never certifies and never repeats the same method (R4)", holds: (f, e, t) => e.kind !== "verified-nonzero" || (t.kind !== "certified" && !(t.kind === "erasing" && f.kind === "verifying" && t.method === f.method)) },
      { id: "W5", words: "erasing starts only from the typed word or the next method of the chain (R2)", holds: (f, _e, t) => t.kind !== "erasing" || f.kind === "awaiting-erase-word" || f.kind === "erasing" || f.kind === "verifying" },
    ],
    unreachable: [
      { id: "W6", words: "no erasing without the typed word (R2)", without: ["typed-erase"], unreachable: ["erasing", "verifying", "certified", "failed"] },
      { id: "W7", words: "no erasing without a console (R2)", without: ["disks-listed-with-console"], unreachable: ["awaiting-erase-word", "erasing", "verifying", "certified", "failed"] },
      { id: "W8", words: "no certificate without a verified read-back (R4)", without: ["verified-zero"], unreachable: ["certified"] },
    ],
  };
};
