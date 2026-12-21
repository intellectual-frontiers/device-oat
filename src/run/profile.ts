/** Depth profiles: how long and how hard each test runs. */
import { assertNever } from "../core/result.ts";

export type Depth = "quick" | "moderate" | "standard" | "thorough";
export interface Profile {
  readonly burnSecs: number;
  readonly memPasses: number;
  readonly memPercent: number;
  readonly memMaxSecs: number;             // the memory test is time-boxed: when this runs out it stops and reports the part that was covered
  readonly diskSampleGiB: number | null;   // null = whole disk (bounded by diskMaxSecs)
  readonly diskMaxSecs: number;
}
export const profileFor = (d: Depth): Profile => {
  switch (d) {
    case "quick": return { burnSecs: 300, memPasses: 1, memPercent: 60, memMaxSecs: 900, diskSampleGiB: 12, diskMaxSecs: 600 };
    case "moderate": return { burnSecs: 600, memPasses: 1, memPercent: 50, memMaxSecs: 600, diskSampleGiB: 4, diskMaxSecs: 300 };
    case "standard": return { burnSecs: 1800, memPasses: 2, memPercent: 80, memMaxSecs: 5400, diskSampleGiB: null, diskMaxSecs: 7200 };
    case "thorough": return { burnSecs: 7200, memPasses: 4, memPercent: 85, memMaxSecs: 14400, diskSampleGiB: null, diskMaxSecs: 21600 };
    default: return assertNever(d, "Depth");
  }
};
