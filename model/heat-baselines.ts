/** Heat curves of known-good machines, by CPU model (spec 022 FR-005). Generic: this file holds only data a machine earned (a plain REUSE verdict and its measured curve), never machine names. Data only. */
import type { HeatCurve } from "../src/run/fast.ts";

export interface EarnedCurve extends HeatCurve { readonly verdict: string }
export const heatBaselines: Readonly<Record<string, readonly EarnedCurve[]>> = {
  // "<cpu model string>": [{ risePerMinFirst3: 9, plateauC: 78, verdict: "reuse" }],
};

/** Only a plain REUSE verdict earns a place: caution, retire and cooling verdicts never count as known-good. */
export const knownHeatCurves = (cpuModel: string): readonly HeatCurve[] => (heatBaselines[cpuModel] ?? []).filter((c) => c.verdict === "reuse");
