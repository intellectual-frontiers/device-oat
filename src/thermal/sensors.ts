/** Reading temperatures from sysfs. CPU limits use the CPU sensor only; drives are kept apart. */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { celsius, type Celsius } from "../core/brand.ts";

const readNum = (p: string): number | null => {
  try { const n = Number(readFileSync(p, "utf8").trim()); return Number.isFinite(n) ? n : null; } catch { return null; }
};
const readStr = (p: string): string => { try { return readFileSync(p, "utf8").trim(); } catch { return ""; } };
const ls = (p: string): string[] => { try { return readdirSync(p); } catch { return []; } };

export interface Sensor { readonly label: string; readonly path: string; readonly critPath: string | null }

const hwmons = (root: string): { readonly dir: string; readonly name: string }[] =>
  ls(join(root, "sys/class/hwmon")).filter((d) => d.startsWith("hwmon")).map((d) => ({ dir: join(root, "sys/class/hwmon", d), name: readStr(join(root, "sys/class/hwmon", d, "name")) }));

const tempInputs = (dir: string): string[] => ls(dir).filter((f) => /^temp\d+_input$/.test(f)).map((f) => join(dir, f));
const labelOf = (name: string, input: string): string => `${name}/${readStr(input.replace(/_input$/, "_label")) || input.split("/").pop()}`;
const critOf = (input: string): string | null => { const c = input.replace(/_input$/, "_crit"); return existsSync(c) ? c : null; };

export const cpuSensors = (root = "/"): readonly Sensor[] => {
  const direct = hwmons(root).filter((h) => ["k10temp", "coretemp", "zenpower"].includes(h.name))
    .flatMap((h) => tempInputs(h.dir).map((p) => ({ label: labelOf(h.name, p), path: p, critPath: critOf(p) })));
  if (direct.length > 0) return direct;
  const zones = ls(join(root, "sys/class/thermal")).filter((z) => z.startsWith("thermal_zone"))
    .filter((z) => /^(x86_pkg_temp|cpu|tcpu)/i.test(readStr(join(root, "sys/class/thermal", z, "type"))))
    .map((z) => ({ label: `thermal/${z}`, path: join(root, "sys/class/thermal", z, "temp"), critPath: null }));
  if (zones.length > 0) return zones;
  return hwmons(root).filter((h) => !["nvme", "drivetemp"].includes(h.name) && !/^(iwlwifi|ath)/.test(h.name))
    .flatMap((h) => tempInputs(h.dir).map((p) => ({ label: labelOf(h.name, p), path: p, critPath: critOf(p) })));
};

export const driveSensors = (root = "/"): readonly Sensor[] =>
  hwmons(root).filter((h) => ["nvme", "drivetemp"].includes(h.name)).flatMap((h) => {
    const p = join(h.dir, "temp1_input");
    return existsSync(p) ? [{ label: `${h.name}/${h.dir.split("/").pop()}`, path: p, critPath: existsSync(join(h.dir, "temp1_max")) ? join(h.dir, "temp1_max") : null }] : [];
  });

export interface Hottest { readonly value: Celsius; readonly sensor: string }
export const hottest = (sensors: readonly Sensor[]): Hottest | null => {
  let best: Hottest | null = null;
  for (const s of sensors) {
    const raw = readNum(s.path);
    if (raw === null || raw <= 0) continue;
    const c = Math.round(raw / 1000);
    if (c >= 150) continue;
    if (best === null || c > best.value) best = { value: celsius(c), sensor: s.label };
  }
  return best;
};

export type TjmaxSource = "setting" | "kernel-crit" | "assumed-ryzen" | "default";
/** The chip's own limit: setting, then the kernel's temp*_crit, then Ryzen mobile (assumed 105), else 100. */
export const cpuTjmax = (setting: number | null, sensors: readonly Sensor[], cpuModel: string): { readonly tjmax: number; readonly source: TjmaxSource } => {
  if (setting !== null) return { tjmax: setting, source: "setting" };
  let best = 0;
  for (const s of sensors) {
    if (s.critPath === null) continue;
    const c = readNum(s.critPath);
    if (c !== null) { const v = Math.round(c / 1000); if (v >= 80 && v <= 125 && v > best) best = v; }
  }
  if (best > 0) return { tjmax: best, source: "kernel-crit" };
  if (/Ryzen/i.test(cpuModel)) return { tjmax: 105, source: "assumed-ryzen" };
  return { tjmax: 100, source: "default" };
};

export const throttleCount = (root = "/"): number | null => {
  const base = join(root, "sys/devices/system/cpu");
  let sum = 0, seen = false;
  for (const c of ls(base).filter((x) => /^cpu\d+$/.test(x))) {
    const dir = join(base, c, "thermal_throttle");
    for (const f of ls(dir).filter((x) => x.endsWith("_throttle_count"))) { const n = readNum(join(dir, f)); if (n !== null) { sum += n; seen = true; } }
  }
  return seen ? sum : null;
};
