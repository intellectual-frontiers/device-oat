/** Heat curves of known-good machines, by CPU model (spec 022 FR-005). Add a line when a machine of that model has a REUSE verdict and its heat-curve.json looks right. Data only. */
import type { HeatCurve } from "../src/run/fast.ts";

export const heatBaselines: Readonly<Record<string, readonly HeatCurve[]>> = {
  // "AMD Ryzen 7 4800U with Radeon Graphics": [{ risePerMinFirst3: 9, plateauC: 78 }],   // fill from the three burn-ins that finish with a verdict
};
export const knownHeatCurves = (cpuModel: string): readonly HeatCurve[] => heatBaselines[cpuModel] ?? [];
