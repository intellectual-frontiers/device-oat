/** Fast burn-in tier (spec 022): stop on first proof, sampled disk reads, skip what is already proven, judge the heat curve against known-good machines. Pure functions only. */
import type { SmartReading } from "../domain/types.ts";

export interface TempSample { readonly atSec: number; readonly c: number }

// @satisfies 022-FR-001
/** True when the temperature rose by less than `slopePerMin` over the last `windowSecs`: the machine has reached its steady state, more load proves nothing new. */
export const plateaued = (samples: readonly TempSample[], windowSecs = 180, slopePerMin = 0.5): boolean => {
  const last = samples.at(-1); if (last === undefined) return false;
  const inWin = samples.filter((s) => s.atSec >= last.atSec - windowSecs);
  const first = inWin[0]; if (first === undefined || last.atSec - first.atSec < windowSecs * 0.9) return false;
  const n = inWin.length; const mx = inWin.reduce((a, s) => a + s.atSec, 0) / n; const my = inWin.reduce((a, s) => a + s.c, 0) / n;
  const den = inWin.reduce((a, s) => a + (s.atSec - mx) ** 2, 0); if (den === 0) return false;
  const slope = inWin.reduce((a, s) => a + (s.atSec - mx) * (s.c - my), 0) / den;   // C per second (least squares)
  return slope * 60 < slopePerMin;
};

export interface HeatCurve { readonly risePerMinFirst3: number; readonly plateauC: number }
// @satisfies 022-FR-005
/** Summary of how the machine heated up: rise rate over the first 3 minutes and the temperature it settled at. */
export const heatCurve = (samples: readonly TempSample[]): HeatCurve | null => {
  const first = samples[0]; const last = samples.at(-1); if (first === undefined || last === undefined || last.atSec - first.atSec < 180) return null;
  const at3 = samples.find((s) => s.atSec - first.atSec >= 180); if (at3 === undefined) return null;
  const tail = samples.filter((s) => s.atSec >= last.atSec - 60);
  return { risePerMinFirst3: (at3.c - first.c) / 3, plateauC: tail.reduce((a, s) => a + s.c, 0) / tail.length };
};

export type CurveJudgement = { readonly tag: "no-baseline" } | { readonly tag: "normal" } | { readonly tag: "outlier"; readonly why: string };
// @satisfies 022-FR-005
/** Compares a curve with the average of known-good machines of the same CPU model: more than 8 C hotter at the plateau or rising over 50 % faster is an outlier. */
export const judgeCurve = (c: HeatCurve, known: readonly HeatCurve[]): CurveJudgement => {
  if (known.length === 0) return { tag: "no-baseline" };
  const avgP = known.reduce((a, k) => a + k.plateauC, 0) / known.length; const avgR = known.reduce((a, k) => a + k.risePerMinFirst3, 0) / known.length;
  if (c.plateauC > avgP + 8) return { tag: "outlier", why: `settles at ${c.plateauC.toFixed(0)} C, ${(c.plateauC - avgP).toFixed(0)} C hotter than ${known.length} known-good machine(s) of this model (${avgP.toFixed(0)} C)` };
  if (avgR > 0.5 && c.risePerMinFirst3 > avgR * 1.5) return { tag: "outlier", why: `heats up at ${c.risePerMinFirst3.toFixed(1)} C/min, over 50% faster than known-good machines (${avgR.toFixed(1)} C/min)` };
  return { tag: "normal" };
};

export interface DiskPlan { readonly edgePercent: number; readonly randomRegions: number; readonly regionMiB: number }
// @satisfies 022-FR-003
/** fio argument sets: the first and last edgePercent of the disk, plus random regions in between. Reads only. */
export const diskSampleJobs = (path: string, sizeBytes: number, p: DiskPlan): readonly (readonly string[])[] => {
  const MiB = 1024 ** 2;   // O_DIRECT reads must start and end on block boundaries: everything is a whole number of MiB
  const total = Math.floor(sizeBytes / MiB) * MiB;
  const edge = Math.min(total, Math.max(64 * MiB, Math.floor(total * p.edgePercent / 100 / MiB) * MiB));
  const common = ["--bs=1M", "--readonly", "--direct=1", "--output-format=json"];
  return [
    ["--name=head", `--filename=${path}`, "--rw=read", "--offset=0", `--size=${edge}`, ...common],
    ["--name=tail", `--filename=${path}`, "--rw=read", `--offset=${Math.max(0, total - edge)}`, `--size=${edge}`, ...common],
    ["--name=random", `--filename=${path}`, "--rw=randread", `--io_size=${p.randomRegions * p.regionMiB}M`, `--size=${total}`, ...common],
  ];
};

// @satisfies 022-FR-007
/** A disk whose own counters already prove health (SMART passed, no sector errors, little wear or long proven use) gets only the sampled scan. */
export const proven = (s: SmartReading): boolean => {
  if (s.tag !== "available" || s.overallPassed !== true) return false;
  if (s.reallocated > 0 || s.pending > 0 || s.uncorrectable > 0 || s.reportedUncorrect > 0 || s.crcErrors > 0) return false;
  const wear = s.wearPercent === null ? null : Number(s.wearPercent);
  return (wear !== null && wear < 20) || (wear === null && s.powerOnHours !== null && s.powerOnHours > 500);
};

/** What a failed fio read means. EINVAL (22) and permission errors come from how the read was asked for, never from the disk, so they are "not-run", not a disk fault. */
export type FioVerdict = { readonly tag: "ok" } | { readonly tag: "disk-error" } | { readonly tag: "not-a-disk-fault"; readonly errno: number };
export const classifyFioError = (errno: number): FioVerdict =>
  errno === 0 ? { tag: "ok" } : [1, 2, 13, 22].includes(errno) ? { tag: "not-a-disk-fault", errno } : { tag: "disk-error" };
