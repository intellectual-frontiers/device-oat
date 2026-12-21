/** Depth profiles: how long and how hard each test runs. */
import { assertNever } from "../core/result.ts";

export type Depth = "fast" | "quick" | "moderate" | "standard" | "thorough";
export interface Profile {
  readonly burnSecs: number;
  readonly memPasses: number;
  readonly memPercent: number;
  readonly memMaxSecs: number;             // the memory test is time-boxed: when this runs out it stops and reports the part that was covered
  readonly diskSampleGiB: number | null;   // null = whole disk (bounded by diskMaxSecs)
  readonly diskMaxSecs: number;
  readonly fast: FastPlan | null;          // the 15-minute tier (spec 022); null = the older sequential profiles
}
// @satisfies 022-FR-002 022-FR-001
/** CPU, memory, disk and network run together; the load stops when the temperature has settled. */
export interface FastPlan { readonly minSecs: number; readonly maxSecs: number; readonly edgePercent: number; readonly randomRegions: number; readonly regionMiB: number }
export const profileFor = (d: Depth): Profile => {
  switch (d) {
    case "fast": return { burnSecs: 900, memPasses: 1, memPercent: 40, memMaxSecs: 600, diskSampleGiB: null, diskMaxSecs: 600, fast: { minSecs: 420, maxSecs: 900, edgePercent: 2, randomRegions: 300, regionMiB: 16 } };
    case "quick": return { burnSecs: 300, memPasses: 1, memPercent: 60, memMaxSecs: 900, diskSampleGiB: 12, diskMaxSecs: 600, fast: null };
    case "moderate": return { burnSecs: 600, memPasses: 1, memPercent: 50, memMaxSecs: 600, diskSampleGiB: 4, diskMaxSecs: 300, fast: null };
    case "standard": return { burnSecs: 1800, memPasses: 2, memPercent: 80, memMaxSecs: 5400, diskSampleGiB: null, diskMaxSecs: 7200, fast: null };
    case "thorough": return { burnSecs: 7200, memPasses: 4, memPercent: 85, memMaxSecs: 14400, diskSampleGiB: null, diskMaxSecs: 21600, fast: null };
    default: return assertNever(d, "Depth");
  }
};
