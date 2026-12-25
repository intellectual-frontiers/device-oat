/** SMART readings through `smartctl -j`, decoded into SmartReading (no `any`; missing fields become explicit nulls/zeros). */
import { bytes, celsius, percent } from "../core/brand.ts";
import { dig, digNum } from "../core/decode.ts";
import { describeExecError, run } from "../core/exec.ts";
import { BIN } from "../update/sudoers.ts";
import type { DiskIdentity, DiskKind, SmartReading } from "../domain/types.ts";

const attr = (json: unknown, id: number): { readonly value: number | null; readonly raw: number } | null => {
  const table = dig(json, "ata_smart_attributes", "table");
  if (!Array.isArray(table)) return null;
  for (const row of table) if (digNum(row, "id") === id) return { value: digNum(row, "value"), raw: digNum(row, "raw", "value") ?? 0 };
  return null;
};

export const decodeSmart = (j: unknown): SmartReading => {
  if (dig(j, "smart_status") === undefined && /permission denied/i.test(JSON.stringify(dig(j, "smartctl", "messages") ?? ""))) return { tag: "unavailable", why: "SMART needs root: run as root (sudo device-ops oat interrogate)" };
  if (dig(j, "smart_status") === undefined) return { tag: "unavailable", why: "no SMART data (USB bridge or virtual disk?)" };
  const nv = dig(j, "nvme_smart_health_information_log");
  const wearAttr = attr(j, 231) ?? attr(j, 177) ?? attr(j, 233);
  const nvUsed = digNum(nv, "percentage_used");
  const wear = nvUsed ?? (wearAttr?.value != null ? 100 - wearAttr.value : null);
  const passed = dig(j, "smart_status", "passed");
  const temp = digNum(j, "temperature", "current");
  return {
    tag: "available",
    overallPassed: typeof passed === "boolean" ? passed : null,
    powerOnHours: digNum(j, "power_on_time", "hours") ?? digNum(nv, "power_on_hours"),
    temperature: temp === null ? null : celsius(temp),
    wearPercent: wear === null ? null : percent(wear),
    reallocated: attr(j, 5)?.raw ?? 0,
    pending: attr(j, 197)?.raw ?? 0,
    uncorrectable: attr(j, 198)?.raw ?? 0,
    reportedUncorrect: attr(j, 187)?.raw ?? 0,
    crcErrors: attr(j, 199)?.raw ?? 0,
    nvme: {
      criticalWarning: digNum(nv, "critical_warning") ?? 0,
      mediaErrors: digNum(nv, "media_errors") ?? 0,
      availableSpare: digNum(nv, "available_spare"),
      spareThreshold: digNum(nv, "available_spare_threshold") ?? 0,
      unsafeShutdowns: digNum(nv, "unsafe_shutdowns"),
    },
    warningTemperature: null,
  };
};

/** What a root run of smartctl says about every disk, fetched once through the account's own pinned sudo rule (`device-ops root smart-read`), for runs that are not root. */
let viaRoot: Promise<Readonly<Record<string, unknown>> | null> | null = null;
const smartViaRoot = (): Promise<Readonly<Record<string, unknown>> | null> => {
  viaRoot ??= run("sudo", ["-n", BIN, "root", "smart-read"], { timeoutMs: 120_000 }).then((r) => { if (r.tag === "err") return null; try { const j: unknown = JSON.parse(r.value.stdout); return typeof j === "object" && j !== null && !Array.isArray(j) ? Object.fromEntries(Object.entries(j)) : null; } catch { return null; } });
  return viaRoot;
};

/** The raw smartctl JSON of one disk, directly or, for a run that is not root, through the read-only root verb; null where neither gives any. */
export const readSmartJson = async (path: string): Promise<unknown> => {
  const r = await run("smartctl", ["-a", "-j", path], { timeoutMs: 30_000 });
  if (r.tag === "ok") { try { const j: unknown = JSON.parse(r.value.stdout); if (dig(j, "smart_status") !== undefined) return j; } catch { /* fall through */ } }
  if (process.getuid?.() === 0) return null;
  const all = await smartViaRoot();
  return all?.[path] ?? null;
};

export const readSmart = async (path: string): Promise<SmartReading> => {
  const r = await run("smartctl", ["-a", "-j", path], { timeoutMs: 30_000 });
  const direct = ((): SmartReading => { if (r.tag === "err") return { tag: "unavailable", why: describeExecError(r.error) }; try { return decodeSmart(JSON.parse(r.value.stdout)); } catch { return { tag: "unavailable", why: "smartctl output was not JSON" }; } })();
  if (direct.tag === "available" || process.getuid?.() === 0) return direct;
  const all = await smartViaRoot();   // not root and no reading: ask root, read-only
  const j = all?.[path];
  if (j !== undefined) return decodeSmart(j);
  return direct.tag === "unavailable" ? { tag: "unavailable", why: `${direct.why}; the read-only root path (sudo -n device-ops root smart-read) ${all === null ? "did not answer" : `gave nothing for ${path}`}` } : direct;
};

export const kindOf = (name: string, tran: string, rota: boolean): DiskKind =>
  name.startsWith("nvme") ? "nvme" : tran === "usb" ? "usb" : rota ? "hdd" : tran === "sata" || tran === "ata" ? "ssd" : "unknown";

export const sizeOf: typeof bytes = bytes;
export type { DiskIdentity };
