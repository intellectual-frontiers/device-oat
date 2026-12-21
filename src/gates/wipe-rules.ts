/** The wipe gate's transitions and its ranking function as data: the explorer runs them and the SMT proof reasons about them, so they cannot disagree. */

export type WipeKind = "idle" | "listed" | "awaiting-erase-word" | "refused-no-console" | "cancelled" | "erasing" | "verifying" | "certified" | "failed";
export type WipeEventKind =
  | "boot-wipe-mode" | "disks-listed-with-console" | "disks-listed-without-console" | "typed-erase" | "typed-other"
  | "silence-90s" | "erase-finished" | "erase-unsupported-or-failed" | "verified-zero" | "verified-nonzero";

/** Where a transition leads. The method index only exists in erasing and verifying. */
export type Target =
  | { readonly kind: "plain"; readonly state: Exclude<WipeKind, "erasing" | "verifying" | "failed"> }
  | { readonly kind: "erasing-first-method" }
  | { readonly kind: "verifying-same-method" }
  | { readonly kind: "erasing-next-method-or-failed" };

export interface WipeRule { readonly from: WipeKind; readonly event: WipeEventKind; readonly to: Target }

export const wipeKinds: readonly WipeKind[] = ["idle", "listed", "awaiting-erase-word", "refused-no-console", "cancelled", "erasing", "verifying", "certified", "failed"];
export const wipeEventKinds: readonly WipeEventKind[] = [
  "boot-wipe-mode", "disks-listed-with-console", "disks-listed-without-console", "typed-erase", "typed-other",
  "silence-90s", "erase-finished", "erase-unsupported-or-failed", "verified-zero", "verified-nonzero",
];
export const wipeTerminal: readonly WipeKind[] = ["refused-no-console", "cancelled", "certified", "failed"];

export const wipeRules: readonly WipeRule[] = [
  { from: "idle", event: "boot-wipe-mode", to: { kind: "plain", state: "listed" } },
  { from: "listed", event: "disks-listed-with-console", to: { kind: "plain", state: "awaiting-erase-word" } },
  { from: "listed", event: "disks-listed-without-console", to: { kind: "plain", state: "refused-no-console" } },
  { from: "awaiting-erase-word", event: "typed-erase", to: { kind: "erasing-first-method" } },
  { from: "awaiting-erase-word", event: "typed-other", to: { kind: "plain", state: "cancelled" } },
  { from: "awaiting-erase-word", event: "silence-90s", to: { kind: "plain", state: "cancelled" } },
  { from: "erasing", event: "erase-finished", to: { kind: "verifying-same-method" } },
  { from: "erasing", event: "erase-unsupported-or-failed", to: { kind: "erasing-next-method-or-failed" } },
  { from: "verifying", event: "verified-zero", to: { kind: "plain", state: "certified" } },
  { from: "verifying", event: "verified-nonzero", to: { kind: "erasing-next-method-or-failed" } },
];

/** rank = constant + perRemaining * (methods - method) + perMethods * methods; every transition out of a non-terminal state must lower it, and it never goes below 0. */
export interface Rank { readonly constant: number; readonly perRemaining: number; readonly perMethods: number }
export const wipeRank: Readonly<Record<WipeKind, Rank>> = {
  idle: { constant: 5, perRemaining: 0, perMethods: 2 },
  listed: { constant: 4, perRemaining: 0, perMethods: 2 },
  "awaiting-erase-word": { constant: 3, perRemaining: 0, perMethods: 2 },
  erasing: { constant: 1, perRemaining: 2, perMethods: 0 },
  verifying: { constant: 0, perRemaining: 2, perMethods: 0 },
  "refused-no-console": { constant: 0, perRemaining: 0, perMethods: 0 },
  cancelled: { constant: 0, perRemaining: 0, perMethods: 0 },
  certified: { constant: 0, perRemaining: 0, perMethods: 0 },
  failed: { constant: 0, perRemaining: 0, perMethods: 0 },
};
