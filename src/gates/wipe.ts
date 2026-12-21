/** The wipe gate of spec 010 (R2 to R4) as a state machine; `methods` is the length of the method chain tried on one disk. */
import { err, ok, type Result } from "../core/result.ts";
import { assertNever } from "../core/result.ts";
import type { Machine } from "./machine.ts";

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

const bad = (s: WipeState, e: WipeEvent): Result<WipeState, string> => err(`${e.kind} is not allowed in ${s.kind}`);

export const wipeMachine = (methods: number): Machine<WipeState, WipeEvent> => {
  /** The next method, or failure when the chain is exhausted. */
  const next = (method: number): WipeState => (method + 1 < methods ? { kind: "erasing", method: method + 1 } : { kind: "failed" });
  const step = (s: WipeState, e: WipeEvent): Result<WipeState, string> => {
    switch (s.kind) {
      case "idle": return e.kind === "boot-wipe-mode" ? ok({ kind: "listed" }) : bad(s, e);
      case "listed":
        return e.kind === "disks-listed-with-console" ? ok({ kind: "awaiting-erase-word" })
          : e.kind === "disks-listed-without-console" ? ok({ kind: "refused-no-console" })
          : bad(s, e);
      case "awaiting-erase-word":
        return e.kind === "typed-erase" ? ok({ kind: "erasing", method: 0 })
          : e.kind === "typed-other" || e.kind === "silence-90s" ? ok({ kind: "cancelled" })
          : bad(s, e);
      case "erasing":
        return e.kind === "erase-finished" ? ok({ kind: "verifying", method: s.method })
          : e.kind === "erase-unsupported-or-failed" ? ok(next(s.method))
          : bad(s, e);
      case "verifying":
        return e.kind === "verified-zero" ? ok({ kind: "certified" })
          : e.kind === "verified-nonzero" ? ok(next(s.method))
          : bad(s, e);
      case "refused-no-console":
      case "cancelled":
      case "certified":
      case "failed":
        return bad(s, e);
      default: return assertNever(s, "wipe state");
    }
  };
  return {
    name: `wipe(methods=${methods})`,
    initial: { kind: "idle" },
    events: [
      { kind: "boot-wipe-mode" }, { kind: "disks-listed-with-console" }, { kind: "disks-listed-without-console" }, { kind: "typed-erase" }, { kind: "typed-other" },
      { kind: "silence-90s" }, { kind: "erase-finished" }, { kind: "erase-unsupported-or-failed" }, { kind: "verified-zero" }, { kind: "verified-nonzero" },
    ],
    stateKinds: ["idle", "listed", "awaiting-erase-word", "refused-no-console", "cancelled", "erasing", "verifying", "certified", "failed"],
    step,
    isTerminal: (s) => s.kind === "refused-no-console" || s.kind === "cancelled" || s.kind === "certified" || s.kind === "failed",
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
