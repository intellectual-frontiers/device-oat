/**
 * Boot continuity as a power-quality score (spec 033 FR-011): every boot of the last 30 days with its hour, scored by unclean boots a week and by whether they cluster at one hour of day (a timer, a breaker or a neighbour). Pure.
 *
 * @module
 */
import type { Facts, Signal, State } from "./model.ts";

export const CONTINUITY = { days: 30, minUnclean: 3, windowHours: 3, shareDegraded: 0.6 } as const;

export interface BootTime { readonly at: string; readonly unclean: boolean }

/** 100 for a month of clean stops; 25 points off for each unclean boot a week. */
export const powerQualityScore = (unclean: number, days: number): number => Math.max(0, Math.round(100 - 25 * (unclean / Math.max(1, days / 7))));

/** The `windowHours`-hour window of the day (UTC, circular) holding the most unclean boots: its first hour and how many fell in it. */
export const busiestWindow = (unclean: readonly BootTime[]): { readonly startHour: number; readonly count: number } => {
  const hours = unclean.map((b) => new Date(b.at).getUTCHours());
  let best = { startHour: 0, count: 0 };
  for (let s = 0; s < 24; s++) {
    const count = hours.filter((h) => (h - s + 24) % 24 < CONTINUITY.windowHours).length;
    if (count > best.count) best = { startHour: s, count };
  }
  return best;
};

const hh = (h: number): string => `${String(h % 24).padStart(2, "0")}:00`;

// @satisfies 033-FR-011
export const continuitySignals = (now: Facts): readonly Signal[] => {
  const times = now.bootTimes;
  if (times === undefined) return [];
  const unclean = times.filter((b) => b.unclean);
  const score = powerQualityScore(unclean.length, CONTINUITY.days);
  const out: Signal[] = [{ id: "power-quality-score", component: "power", subject: "", state: "ready", value: score, unit: "points", note: `power-quality score ${score} of 100 (${unclean.length} unclean of ${times.length} boots in ${CONTINUITY.days} days)` }];
  if (unclean.length >= CONTINUITY.minUnclean) {
    const w = busiestWindow(unclean), share = w.count / unclean.length;
    const state: State = share >= CONTINUITY.shareDegraded ? "degraded" : "ready";
    out.push({ id: "unclean-boot-hour", component: "power", subject: "", state, value: Math.round(share * 100), unit: "%", note: state === "ready" ? `unclean boots do not cluster at an hour of day (most in one ${CONTINUITY.windowHours}-hour window: ${w.count} of ${unclean.length})` : `${w.count} of ${unclean.length} unclean boots fell between ${hh(w.startHour)} and ${hh(w.startHour + CONTINUITY.windowHours)} UTC (a timer, a breaker or a neighbour?)` });
  }
  return out;
};
