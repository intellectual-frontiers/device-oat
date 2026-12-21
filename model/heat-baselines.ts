/** Heat curves of known-good machines, by CPU model (spec 022 FR-005). Only a machine with a plain REUSE verdict and a healthy heat-curve.json may be added. Data only. */
import type { HeatCurve } from "../src/run/fast.ts";

export const heatBaselines: Readonly<Record<string, readonly HeatCurve[]>> = {
  // "AMD Ryzen 7 4800U with Radeon Graphics": [{ risePerMinFirst3: 9, plateauC: 78 }],
};

/** Machines that must never count as known-good, with the reason (owner relay 2026-12-21). All three first burn-ins ended REUSE WITH CAUTION, so none qualifies yet. */
export const neverKnownGood: readonly { readonly machine: string; readonly why: string }[] = [
  { machine: "asrock4x4-4800u-01", why: "4X4 BOX peaked at 98 C under load: a cooling problem, not a reference" },
  { machine: "intelnuc8i7beh-8559u-01", why: "NUC overheated during its burn-in: not a reference" },
  { machine: "microvenusseries-13700h-01", why: "ended REUSE WITH CAUTION: not a reference until a plain REUSE verdict" },
];
export const knownHeatCurves = (cpuModel: string): readonly HeatCurve[] => heatBaselines[cpuModel] ?? [];
