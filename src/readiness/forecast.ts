/**
 * Predictions without machine learning (spec 033 FR-019): a Theil-Sen slope over a signal's history gives a time to the next limit with an interval. Pure.
 *
 * @module
 */
import type { Component, Facts, Signal, State } from "./model.ts";

/** The planning horizon: a limit whose near end is inside it is at-risk; inside the look-ahead it is degraded. */
export const FORECAST = { horizonDays: 30, lookAheadDays: 90, minPoints: 24, minSpanDays: 7, maxPairsPoints: 200 } as const;

export interface Fit { readonly slope: number; readonly lo: number; readonly hi: number; readonly n: number; readonly spanDays: number }

const DAY = 86_400_000;
const pick = (sorted: readonly number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))] ?? 0;

/** Theil-Sen: the median of the slopes between every pair of points (per day), with the 10th and 90th percentile as the interval. Null where the series is too short to say anything. */
export const theilSen = (points: readonly { readonly t: number; readonly y: number }[]): Fit | null => {
  if (points.length < FORECAST.minPoints) return null;
  const step = Math.max(1, Math.ceil(points.length / FORECAST.maxPairsPoints));
  const p = points.filter((_, i) => i % step === 0);
  const first = p[0], last = p[p.length - 1];
  if (first === undefined || last === undefined) return null;
  const spanDays = (last.t - first.t) / DAY;
  if (!(spanDays >= FORECAST.minSpanDays)) return null;
  const slopes: number[] = [];
  for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
    const a = p[i], b = p[j];
    if (a === undefined || b === undefined) continue;
    const dt = (b.t - a.t) / DAY;
    if (dt >= 0.5) slopes.push((b.y - a.y) / dt);
  }
  if (slopes.length === 0) return null;
  slopes.sort((x, y) => x - y);
  return { slope: pick(slopes, 0.5), lo: pick(slopes, 0.1), hi: pick(slopes, 0.9), n: points.length, spanDays };
};

/** Days until `limit` from `cur` at `perDay`; null where the series is not heading there. */
export const daysTo = (cur: number, limit: number, perDay: number, up: boolean): number | null => {
  const gap = up ? limit - cur : cur - limit;
  if (gap <= 0) return 0;
  const rate = up ? perDay : -perDay;
  return rate > 0 ? gap / rate : null;
};

const about = (d: number | null): string => (d === null ? "not in view" : d < 1 ? "under a day" : `${Math.round(d)} days`);

/** The state of a forecast: at-risk when the near end of the interval is inside the horizon, degraded inside the look-ahead; ready when the middle estimate does not head to the limit. */
export const forecastState = (near: number | null, mid: number | null): State => (mid === null || near === null ? "ready" : near <= FORECAST.horizonDays ? "at-risk" : near <= FORECAST.lookAheadDays ? "degraded" : "ready");

interface Series { readonly id: string; readonly component: Component; readonly subject: string; readonly unit: string; readonly limit: number; readonly up: boolean; readonly label: string; readonly of: (f: Facts) => number | null }

const seriesOf = (now: Facts): readonly Series[] => [
  ...now.drives.flatMap((d): readonly Series[] => [
    { id: "forecast-wear", component: "storage", subject: d.id, unit: "%", limit: 90, up: true, label: "endurance used", of: (f) => f.drives.find((x) => x.id === d.id)?.wearPct ?? null },
    { id: "forecast-spare", component: "storage", subject: d.id, unit: "%", limit: d.spareThreshold ?? 10, up: false, label: "spare left", of: (f) => f.drives.find((x) => x.id === d.id)?.spare ?? null },
  ]),
  { id: "forecast-root-free", component: "storage", subject: "/", unit: "%", limit: 5, up: false, label: "of the root file system free", of: (f) => f.rootFreePct },
];

/** The forecast signals of a reading: only those with enough history, and a non-ready state only where the middle estimate itself heads to the limit. */
// @satisfies 033-FR-019
export const forecastSignals = (now: Facts, history: readonly Facts[]): readonly Signal[] => {
  const out: Signal[] = [];
  const all = [...history, now];
  for (const s of seriesOf(now)) {
    const cur = s.of(now); if (cur === null) continue;
    const points = all.flatMap((f) => { const y = s.of(f), t = Date.parse(f.at); return y === null || !Number.isFinite(t) ? [] : [{ t, y }]; });
    const fit = theilSen(points); if (fit === null) continue;
    const mid = daysTo(cur, s.limit, fit.slope, s.up);
    // the near end is the steepest slope the data allows, the far end the gentlest
    const near = daysTo(cur, s.limit, s.up ? fit.hi : fit.lo, s.up), far = daysTo(cur, s.limit, s.up ? fit.lo : fit.hi, s.up);
    const state = forecastState(near, mid);
    const rate = Math.abs(fit.slope);
    out.push({ id: s.id, component: s.component, subject: s.subject, state, value: mid === null ? null : Math.round(mid), unit: "days", note: mid === null
      ? `${s.label} ${cur}${s.unit} and not heading to ${s.limit}${s.unit} (${fit.n} readings over ${Math.round(fit.spanDays)} days)`
      : `${s.label} ${cur}${s.unit}, ${rate.toPrecision(2)}${s.unit}/day: ${s.limit}${s.unit} in about ${about(mid)} (between ${about(near)} and ${about(far)}), from ${fit.n} readings over ${Math.round(fit.spanDays)} days` });
  }
  return out;
};
