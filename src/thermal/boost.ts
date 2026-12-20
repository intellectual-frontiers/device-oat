/** Turbo/boost off while the load is eased: less heat for the same temperature headroom. The original setting is saved and ALWAYS restored (on exit, and at the next boot). */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const KNOBS = [
  { path: "/sys/devices/system/cpu/intel_pstate/no_turbo", off: "1" },
  { path: "/sys/devices/system/cpu/cpufreq/boost", off: "0" },
] as const;

export const boostOff = (saveTo: string): boolean => {
  const k = KNOBS.find((x) => existsSync(x.path)); if (k === undefined) return false;
  try {
    if (!existsSync(saveTo)) writeFileSync(saveTo, `${k.path}\n${readFileSync(k.path, "utf8").trim()}\n`);
    writeFileSync(k.path, k.off); return true;
  } catch { return false; }
};
export const boostRestore = (saveTo: string): void => {
  try { if (!existsSync(saveTo)) return; const [path, val] = readFileSync(saveTo, "utf8").split("\n"); if (path !== undefined && val !== undefined && path !== "") writeFileSync(path, val); rmSync(saveTo, { force: true }); } catch { /* best effort */ }
};
