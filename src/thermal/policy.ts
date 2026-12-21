/** Thermal watchdog policy as a pure state machine: readings in, actions out. Only SUSTAINED readings count; a spike does nothing. */
import { celsius, type Celsius } from "../core/brand.ts";
import { assertNever } from "../core/result.ts";

export interface Limits { readonly tjmax: Celsius; readonly pause: Celsius; readonly abort: Celsius; readonly resume: Celsius }
export interface Timing { readonly pauseAfterSecs: number; readonly abortAfterSecs: number; readonly maxHoldSecs: number; readonly driveResumeMargin: number }

export const defaultTiming: Timing = { pauseAfterSecs: 10, abortAfterSecs: 30, maxHoldSecs: 20 * 60, driveResumeMargin: 5 };

/** Freeze at Tjmax-10, stop at Tjmax-3, resume 12 C under the freeze limit. */
// @satisfies 001-FR-005
export const limitsFromTjmax = (tjmax: number): Limits => ({
  tjmax: celsius(tjmax), pause: celsius(tjmax - 10), abort: celsius(tjmax - 3), resume: celsius(tjmax - 22),
});

export interface Reading { readonly cpu: Celsius; readonly drive: Celsius | null; readonly driveLimit: Celsius }

export type Phase = "running" | "paused" | "aborted";
export interface State {
  readonly phase: Phase;
  readonly hotSecs: number;        // consecutive seconds at/above pause limit
  readonly abortSecs: number;      // consecutive seconds at/above abort limit
  readonly heldSecs: number;       // total seconds spent paused
  readonly pauses: number;
  readonly pausedBy: "cpu" | "drive" | null;
}
export const initial: State = { phase: "running", hotSecs: 0, abortSecs: 0, heldSecs: 0, pauses: 0, pausedBy: null };

export type Action =
  | { readonly tag: "none" }
  | { readonly tag: "pause"; readonly by: "cpu" | "drive" }
  | { readonly tag: "resume" }
  | { readonly tag: "abort"; readonly why: "sustained-heat" | "held-too-long" };

export const step = (s: State, r: Reading, limits: Limits, timing: Timing, dtSecs: number): { readonly state: State; readonly action: Action } => {
  switch (s.phase) {
    case "aborted": return { state: s, action: { tag: "none" } };
    case "running":
    case "paused": {
      const hotSecs = r.cpu >= limits.pause ? s.hotSecs + dtSecs : 0;
      const abortSecs = r.cpu >= limits.abort ? s.abortSecs + dtSecs : 0;
      const heldSecs = s.phase === "paused" ? s.heldSecs + dtSecs : s.heldSecs;
      const base = { ...s, hotSecs, abortSecs, heldSecs };
      if (abortSecs >= timing.abortAfterSecs) return { state: { ...base, phase: "aborted" }, action: { tag: "abort", why: "sustained-heat" } };
      if (heldSecs >= timing.maxHoldSecs) return { state: { ...base, phase: "aborted" }, action: { tag: "abort", why: "held-too-long" } };
      const driveHot = r.drive !== null && r.drive > 0 && r.drive >= r.driveLimit;
      if (s.phase === "running") {
        if (driveHot) return { state: { ...base, phase: "paused", pauses: s.pauses + 1, pausedBy: "drive" }, action: { tag: "pause", by: "drive" } };
        if (hotSecs >= timing.pauseAfterSecs) return { state: { ...base, phase: "paused", pauses: s.pauses + 1, pausedBy: "cpu" }, action: { tag: "pause", by: "cpu" } };
        return { state: base, action: { tag: "none" } };
      }
      const driveCool = r.drive === null || r.drive === 0 || r.drive < r.driveLimit - timing.driveResumeMargin;
      if (r.cpu <= limits.resume && driveCool) return { state: { ...base, phase: "running", hotSecs: 0, pausedBy: null }, action: { tag: "resume" } };
      return { state: base, action: { tag: "none" } };
    }
    default: return assertNever(s.phase, "Phase");
  }
};
