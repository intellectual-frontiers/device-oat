/**
 * Reading the machine (spec 033 FR-002, FR-009): passive sources only, as the account, each source allowed to fail, in which case its facts are null and never a pass.
 * The small readers take text so that a test can feed them what a real machine wrote.
 *
 * @module
 */
import { existsSync, readdirSync, readFileSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { dig, digNum } from "../core/decode.ts";
import { run } from "../core/exec.ts";
import { readSmartJson } from "../collect/smart.ts";
import { cpuSensors, cpuTjmax, hottest, throttleCount } from "../thermal/sensors.ts";
import type { DriveFacts, Facts, NicFacts, PsiFacts } from "./model.ts";

const text = (p: string): string | null => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const num = (p: string): number | null => { const t = text(p); if (t === null) return null; const n = Number(t.trim()); return Number.isFinite(n) ? n : null; };
const ls = (p: string): string[] => { try { return readdirSync(p); } catch { return []; } };
const DAY_MS = 86_400_000;

/** `avg300` of a pressure file line (`some` or `full`). */
export const psiAvg300 = (file: string, line: "some" | "full"): number | null => {
  const row = file.split("\n").find((l) => l.startsWith(`${line} `));
  const v = /avg300=([0-9.]+)/.exec(row ?? "")?.[1];
  return v === undefined ? null : Number(v);
};

/** What a SMART JSON says, as drive facts. */
export const driveFrom = (id: string, j: unknown): DriveFacts | null => {
  const passed = dig(j, "smart_status", "passed");
  if (dig(j, "smart_status") === undefined) return null;
  const nv = dig(j, "nvme_smart_health_information_log");
  const attr = (n: number): number | null => { const t = dig(j, "ata_smart_attributes", "table"); if (!Array.isArray(t)) return null; for (const r of t) if (digNum(r, "id") === n) return digNum(r, "raw", "value"); return null; };
  const wear = digNum(nv, "percentage_used");
  const ataWear = ((): number | null => { const t = dig(j, "ata_smart_attributes", "table"); if (!Array.isArray(t)) return null; for (const n of [231, 177, 233]) for (const r of t) if (digNum(r, "id") === n) { const v = digNum(r, "value"); if (v !== null) return 100 - v; } return null; })();
  return {
    id, smartOk: typeof passed === "boolean" ? passed : null, wearPct: wear ?? ataWear, spare: digNum(nv, "available_spare"), spareThreshold: digNum(nv, "available_spare_threshold"),
    criticalWarning: digNum(nv, "critical_warning") ?? 0, mediaErrors: digNum(nv, "media_errors") ?? 0, unsafeShutdowns: digNum(nv, "unsafe_shutdowns"),
    powerCycles: digNum(nv, "power_cycles") ?? digNum(j, "power_cycle_count") ?? attr(12), powerOnHours: digNum(j, "power_on_time", "hours") ?? digNum(nv, "power_on_hours"),
    reallocated: attr(5) ?? 0, pending: attr(197) ?? 0, uncorrectable: attr(198) ?? 0, crcErrors: attr(199) ?? 0, tempC: digNum(j, "temperature", "current"),
  };
};

/** Boots and unclean boots in the last 14 days from the forensic boot ledger (spec 014), one JSON record a line. */
export const bootHistory = (ledger: string, nowMs: number): { readonly boots: number; readonly unclean: number; readonly kinds: string; readonly times: readonly { readonly at: string; readonly unclean: boolean }[] } => {
  let boots = 0, unclean = 0; const kinds = new Map<string, number>(); const times: { at: string; unclean: boolean }[] = [];
  for (const l of ledger.split("\n")) {
    if (!l.includes('"event":"boot"')) continue;
    let j: unknown; try { j = JSON.parse(l); } catch { continue; }
    const at = Number(String(dig(j, "timeUnixNano") ?? "0").slice(0, -6));
    if (!(nowMs - at <= 30 * DAY_MS)) continue;
    const prev = dig(j, "attributes", "previous_boot");
    times.push({ at: new Date(at).toISOString(), unclean: prev !== "first-boot" && prev !== "clean-stop" });
    if (!(nowMs - at <= 14 * DAY_MS)) continue;
    boots++;
    if (prev !== "first-boot" && prev !== "clean-stop") { unclean++; const k = typeof prev === "string" ? prev : "unknown"; kinds.set(k, (kinds.get(k) ?? 0) + 1); }
  }
  return { boots, unclean, kinds: [...kinds].map(([k, n]) => `${k} ${n}`).join(", "), times };
};

/** Corrected and uncorrected counts summed over the memory controllers under /sys/devices/system/edac/mc. */
const edac = (root: string): { readonly ce: number | null; readonly ue: number | null } => {
  const base = join(root, "sys/devices/system/edac/mc");
  const mcs = ls(base).filter((d) => /^mc\d+$/.test(d));
  if (mcs.length === 0) return { ce: null, ue: null };
  let ce = 0, ue = 0;
  for (const m of mcs) { ce += num(join(base, m, "ce_count")) ?? 0; ue += num(join(base, m, "ue_count")) ?? 0; }
  return { ce, ue };
};

/** What the kernel keeps in /sys/fs/pstore: one file for each record of a panic, an oops or a watchdog reset. Null where there is no pstore. */
export const pstoreCount = (root: string): number | null => { const d = join(root, "sys/fs/pstore"); return existsSync(d) ? ls(d).length : null; };

/** Errors counted by the file systems that count them (ext4). Null where none does. */
export const fsErrorCount = (root: string): number | null => { const d = join(root, "sys/fs/ext4"); const fss = ls(d); if (fss.length === 0) return null; return fss.reduce((a, n) => a + (num(join(d, n, "errors_count")) ?? 0), 0); };

/** Mains and battery from /sys/class/power_supply, for a machine that has either. */
export const supplyOf = (root: string): { readonly onMains: boolean | null; readonly batteryPct: number | null } | null => {
  const d = join(root, "sys/class/power_supply"); let onMains: boolean | null = null, bat: number | null = null, found = false;
  for (const n of ls(d)) { const t = (text(join(d, n, "type")) ?? "").trim(); if (t === "Mains") { found = true; onMains = (onMains ?? false) || num(join(d, n, "online")) === 1; } else if (t === "Battery") { found = true; bat = num(join(d, n, "capacity")); } }
  return found ? { onMains, batteryPct: bat } : null;
};

/** Completed operations and busy milliseconds summed over the whole disks, from the stat file of each block device (fields 1, 5 and 10). */
export const ioOf = (root: string): { readonly ios: number; readonly busyMs: number } | null => {
  const d = join(root, "sys/block"); let ios = 0, busy = 0, found = false;
  for (const n of ls(d)) {
    if (/^(loop|ram|zram|dm-|md|sr|fd)/.test(n)) continue;
    const f = (text(join(d, n, "stat")) ?? "").trim().split(/\s+/).map(Number);
    if (f.length < 10 || f.some((x) => !Number.isFinite(x))) continue;
    found = true; ios += (f[0] ?? 0) + (f[4] ?? 0); busy += f[9] ?? 0;
  }
  return found ? { ios, busyMs: busy } : null;
};

const nicsOf = (root: string): readonly NicFacts[] => {
  const base = join(root, "sys/class/net");
  return ls(base).filter((n) => n !== "lo" && existsSync(join(base, n, "device"))).map((name) => {
    const st = (k: string): number | null => num(join(base, name, "statistics", k));
    const rx = st("rx_packets"), tx = st("tx_packets");
    const errs = [st("rx_errors"), st("tx_errors"), st("rx_crc_errors")];
    return { name, carrier: ((): boolean | null => { const c = num(join(base, name, "carrier")); return c === null ? null : c === 1; })(), carrierChanges: num(join(base, name, "carrier_changes")), packets: rx === null && tx === null ? null : (rx ?? 0) + (tx ?? 0), errors: errs.every((e) => e === null) ? null : errs.reduce<number>((a, b) => a + (b ?? 0), 0) };
  });
};

/** Lines of the kernel journal of the last 14 days that match, or null where the journal cannot be read. */
const journalLines = async (pattern: RegExp): Promise<readonly string[] | null> => {
  const r = await run("journalctl", ["-k", "--since", "14 days ago", "--no-pager", "-q", "-o", "cat", "-n", "20000"], { timeoutMs: 30_000 });
  if (r.tag === "err" || (r.value.code !== 0 && r.value.stdout === "")) return null;
  return r.value.stdout.split("\n").filter((l) => pattern.test(l));
};
const journalCount = async (pattern: RegExp): Promise<number | null> => (await journalLines(pattern))?.length ?? null;

/** Machine-check events in kernel journal lines, not lines: one firmware error record (BERT) is dozens of lines (a header, its identifier, a hex dump) and is shown again at every boot until the firmware clears it, so records count once by their identifier; other events count by their own line. */
export const mceEventCount = (lines: readonly string[]): number => {
  const ids = new Set(lines.flatMap((l) => { const m = /Record Identifier:\s*(\S+)/i.exec(l); return m?.[1] === undefined ? [] : [m[1]]; }));
  const own = lines.filter((l) => /\bmce:|machine check/i.test(l) && !/BERT/.test(l)).length;
  const sev = lines.filter((l) => /event severity/i.test(l)).length, skipped = lines.filter((l) => /Skipped \d+ error records/i.test(l)).length;
  const headers = ids.size > 0 ? 0 : sev > 0 ? sev : skipped;
  return ids.size + own + headers;
};

/** Reads everything. `root` re-roots the files under /sys, /proc and /var (tests). */
// @satisfies 033-FR-009
export const collectFacts = async (root = "/", now: Date = new Date()): Promise<Facts> => {
  const disks = await run("lsblk", ["-dnpo", "NAME,TYPE"], { timeoutMs: 15_000 });
  const drives: DriveFacts[] = [];
  if (disks.tag === "ok") for (const line of disks.value.stdout.split("\n")) {
    const [name, type] = line.trim().split(/\s+/);
    if (name === undefined || type !== "disk") continue;
    const d = driveFrom(name.replace(/^\/dev\//, ""), await readSmartJson(name));
    if (d !== null) drives.push(d);
  }
  const sensors = cpuSensors(root), hot = hottest(sensors);
  const model = /^model name\s*:\s*(.*)$/m.exec(text(join(root, "proc/cpuinfo")) ?? "")?.[1] ?? "";
  const mounts = text(join(root, "proc/mounts")), rootLine = mounts?.split("\n").find((l) => l.split(" ")[1] === "/");
  const free = ((): number | null => { try { const s = statfsSync(join(root, "/")); return s.blocks === 0 ? null : Math.round((s.bavail / s.blocks) * 100); } catch { return null; } })();
  const ed = edac(root);
  const vm = text(join(root, "proc/vmstat")), oom = /^oom_kill (\d+)/m.exec(vm ?? "")?.[1];
  const psi = ((): PsiFacts | null => { const c = text(join(root, "proc/pressure/cpu")), m = text(join(root, "proc/pressure/memory")), i = text(join(root, "proc/pressure/io")); if (c === null || m === null || i === null) return null; return { cpuSome300: psiAvg300(c, "some") ?? 0, memFull300: psiAvg300(m, "full") ?? 0, ioFull300: psiAvg300(i, "full") ?? 0 }; })();
  const ntp = await run("timedatectl", ["show", "-p", "NTPSynchronized", "--value"], { timeoutMs: 10_000 });
  const failed = await run("systemctl", ["--failed", "--plain", "--no-legend"], { timeoutMs: 10_000 });
  const ledger = text(join(root, "var/lib/device-ops-forensics/ledger.jsonl"));
  const boots = ledger === null ? null : bootHistory(ledger, now.getTime());
  const pstore = pstoreCount(root), fsErr = fsErrorCount(root), supply = supplyOf(root), io = ioOf(root);
  const mce = await journalLines(/\bmce:|machine check|Hardware Error/i);
  return {
    recordVersion: 1, at: now.toISOString(), bootId: (text(join(root, "proc/sys/kernel/random/boot_id")) ?? "").trim(), drives,
    rootReadOnly: rootLine === undefined ? null : (rootLine.split(" ")[3] ?? "").split(",").includes("ro"), rootFreePct: free,
    edacCorrected: ed.ce, edacUncorrected: ed.ue, mceLines14d: mce === null ? null : mceEventCount(mce), ...(mce === null || mce[0] === undefined ? {} : { mceSample: (mce.find((l) => /event severity|mce:|machine check/i.test(l)) ?? mce[0]).trim().slice(0, 200) }), oomKills: oom === undefined ? null : Number(oom),
    psi, cpuTempC: hot === null ? null : hot.value, cpuTjmaxC: sensors.length === 0 ? null : cpuTjmax(null, sensors, model).tjmax, throttleCount: throttleCount(root),
    nics: nicsOf(root), ntpSynced: ntp.tag === "ok" && ntp.value.code === 0 ? ntp.value.stdout.trim() === "yes" : null,
    failedUnits: failed.tag === "ok" && failed.value.code === 0 ? failed.value.stdout.split("\n").filter((l) => l.trim() !== "").length : null,
    taint: num(join(root, "proc/sys/kernel/tainted")), firmwareErrors14d: await journalCount(/ACPI BIOS Error|ACPI Error|firmware bug|\[Firmware Bug\]/i),
    bootsSeen14d: boots?.boots ?? null, uncleanBoots14d: boots?.unclean ?? null, ...(boots === null || boots.kinds === "" ? {} : { uncleanKinds: boots.kinds }), ...(boots === null ? {} : { bootTimes: boots.times }), pstoreRecords: pstore, fsErrors: fsErr, supply, io,
  };
};
