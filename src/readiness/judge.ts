/**
 * Judging: raw facts (and the history before them) become signals, component states and a report. Pure: no clock, no file, no command.
 *
 * @module
 */
import { continuitySignals } from "./continuity.ts";
import { forecastSignals } from "./forecast.ts";
import { type Component, COMPONENTS, type ComponentVerdict, type DriveFacts, type Facts, READINESS_REPORT_VERSION, type ReadinessReport, type Seen, type Signal, type State, type Trend, rank, worstOf } from "./model.ts";

/** The limits, as data. A value at or above a limit puts the signal in that state. */
export const LIMITS = {
  windowDays: 30,
  wear: { degraded: 70, atRisk: 90 },
  spareAbove: 50,
  mediaErrors: { degraded: 1, atRisk: 10 },
  driveTempC: { degraded: 70, atRisk: 80 },
  reallocated: { degraded: 1, atRisk: 50 },
  rootFreePct: { degraded: 10, atRisk: 5 },
  unsafe: { degradedCount: 20, degradedShare: 0.25, atRiskCount: 50, atRiskShare: 0.5, degradedDelta: 3, atRiskDelta: 8 },
  uncleanBoots14d: { degraded: 1, atRisk: 3 },
  boots14d: { degraded: 8, atRisk: 20 },
  edacCorrected: { degraded: 1, atRisk: 10 },
  mceLines: { degraded: 1, atRisk: 5 },
  oomKills: { degraded: 1, atRisk: 5 },
  psi: { cpu: { degraded: 80, atRisk: 95 }, mem: { degraded: 5, atRisk: 20 }, io: { degraded: 20, atRisk: 50 } },
  marginC: { degraded: 15, atRisk: 8 },
  throttleDelta: { degraded: 1, atRisk: 100 },
  carrierFlaps: { degraded: 4, atRisk: 20 },
  errorRatio: { degraded: 1e-4, atRisk: 1e-3 },
  failedUnits: { degraded: 1, atRisk: 5 },
  firmwareErrors: { degraded: 10, atRisk: 100 },
} as const;

const ms = (iso: string): number => { const t = Date.parse(iso); return Number.isFinite(t) ? t : 0; };
const DAY = 86_400_000;

/** The state for a value against two limits. */
export const byLimit = (v: number, degraded: number, atRisk: number): State => (v >= atRisk ? "at-risk" : v >= degraded ? "degraded" : "ready");

const sig = (component: Component, id: string, subject: string, state: State, value: number | null, unit: string, note: string): Signal => ({ id, component, subject, state, value, unit, note });

/** The oldest value of a counter inside the window, from history (oldest first). Null where there is none or the counter went down. */
const increase = (now: Facts, history: readonly Facts[], pick: (f: Facts) => number | null): number | null => {
  const cur = pick(now); if (cur === null) return null;
  const from = ms(now.at) - LIMITS.windowDays * DAY;
  for (const h of history) {
    if (ms(h.at) < from) continue;
    const v = pick(h);
    if (v === null) continue;
    return cur >= v ? cur - v : null;
  }
  return null;
};
const driveOf = (f: Facts, id: string): DriveFacts | undefined => f.drives.find((d) => d.id === id);

const storageOf = (now: Facts, history: readonly Facts[]): Signal[] => {
  const out: Signal[] = [];
  for (const d of now.drives) {
    const S = (id: string, state: State, value: number | null, unit: string, note: string): void => { out.push(sig("storage", id, d.id, state, value, unit, note)); };
    if (d.smartOk !== null) S("smart-overall", d.smartOk ? "ready" : "failed", d.smartOk ? 1 : 0, "bool", d.smartOk ? "the drive's own verdict is PASSED" : "the drive's own verdict is FAILED");
    S("critical-warning", d.criticalWarning === 0 ? "ready" : (d.criticalWarning & 0x0c) !== 0 ? "failed" : "at-risk", d.criticalWarning, "bits", d.criticalWarning === 0 ? "no critical warning" : `critical warning bits 0x${d.criticalWarning.toString(16)}`);
    if (d.wearPct !== null) S("wear", byLimit(d.wearPct, LIMITS.wear.degraded, LIMITS.wear.atRisk), d.wearPct, "%", `${d.wearPct}% of the rated endurance is used`);
    if (d.spare !== null) S("available-spare", d.spareThreshold !== null && d.spare <= d.spareThreshold ? "at-risk" : d.spare < LIMITS.spareAbove ? "degraded" : "ready", d.spare, "%", `${d.spare}% spare${d.spareThreshold === null ? "" : ` (threshold ${d.spareThreshold}%)`}`);
    const media = increase(now, history, (f) => driveOf(f, d.id)?.mediaErrors ?? null);
    S("media-errors", media !== null && media > 0 ? "at-risk" : byLimit(d.mediaErrors, LIMITS.mediaErrors.degraded, LIMITS.mediaErrors.atRisk), d.mediaErrors, "count", `${d.mediaErrors} media errors${media === null ? "" : `, ${media} new in the window`}`);
    if (d.pending > 0 || d.uncorrectable > 0) S("sectors-unreadable", "at-risk", d.pending + d.uncorrectable, "count", `${d.pending} pending and ${d.uncorrectable} uncorrectable sectors`);
    if (d.reallocated > 0) S("sectors-reallocated", byLimit(d.reallocated, LIMITS.reallocated.degraded, LIMITS.reallocated.atRisk), d.reallocated, "count", `${d.reallocated} reallocated sectors`);
    const crc = increase(now, history, (f) => driveOf(f, d.id)?.crcErrors ?? null);
    if (crc !== null && crc > 0) S("link-crc-errors", "degraded", crc, "count", `${crc} new interface CRC errors (cable or port)`);
    if (d.tempC !== null) S("drive-temperature", byLimit(d.tempC, LIMITS.driveTempC.degraded, LIMITS.driveTempC.atRisk), d.tempC, "C", `${d.tempC} C`);
  }
  if (now.rootReadOnly !== null) out.push(sig("storage", "root-read-only", "/", now.rootReadOnly ? "failed" : "ready", now.rootReadOnly ? 1 : 0, "bool", now.rootReadOnly ? "the root file system is mounted read-only (a drive in trouble makes the kernel do this)" : "the root file system is writable"));
  if (now.rootFreePct !== null) out.push(sig("storage", "root-free", "/", now.rootFreePct <= LIMITS.rootFreePct.atRisk ? "at-risk" : now.rootFreePct <= LIMITS.rootFreePct.degraded ? "degraded" : "ready", now.rootFreePct, "%", `${now.rootFreePct}% of the root file system is free`));
  if (now.psi !== null) out.push(sig("storage", "io-pressure", "", byLimit(now.psi.ioFull300, LIMITS.psi.io.degraded, LIMITS.psi.io.atRisk), now.psi.ioFull300, "%", `tasks fully stalled on io ${now.psi.ioFull300}% of the last 5 minutes`));
  out.push(...forecastSignals(now, history));
  // @satisfies 033-FR-020
  if (now.fsErrors !== undefined && now.fsErrors !== null) { const d = increase(now, history, (f) => f.fsErrors ?? null); out.push(sig("storage", "filesystem-errors", "", (d ?? now.fsErrors) > 0 ? "at-risk" : "ready", now.fsErrors, "count", `${now.fsErrors} file system errors counted${d === null ? "" : `, ${d} new in the window`}`)); }
  if (now.io !== undefined && now.io !== null) {
    const prev = [...history].reverse().find((f) => f.io !== undefined && f.io !== null && f.bootId === now.bootId);
    const dIos = prev?.io === undefined || prev.io === null ? 0 : now.io.ios - prev.io.ios, dBusy = prev?.io === undefined || prev.io === null ? 0 : now.io.busyMs - prev.io.busyMs;
    if (dIos >= 200 && dBusy >= 0) { const ms = Math.round((dBusy / dIos) * 100) / 100; out.push(sig("storage", "io-busy-per-operation", "", ms >= 100 ? "at-risk" : ms >= 30 ? "degraded" : "ready", ms, "ms", `the disks were busy ${ms} ms for each of the last ${dIos} operations`)); }
  }
  const k = now.canary;
  if (k !== undefined) {
    // @satisfies 033-FR-012
    out.push(sig("storage", "canary-checksum", "", k.checksumOk ? "ready" : "failed", k.checksumOk ? 1 : 0, "bool", k.checksumOk ? "a block written, synced and read back kept its checksum" : "a block written, synced and read back came back different"));
    if (k.baselineMs === null || k.baselineMadMs === null) out.push(sig("storage", "canary-fsync", "", "ready", k.fsyncMs, "ms", `fsync takes ${k.fsyncMs} ms; the machine's own baseline is still being learned (first week)`));
    else {
      const band = Math.max(k.baselineMadMs, k.baselineMs * 0.2, 0.2), z = (k.fsyncMs - k.baselineMs) / band;
      out.push(sig("storage", "canary-fsync", "", z >= 12 ? "at-risk" : z >= 6 ? "degraded" : "ready", k.fsyncMs, "ms", `fsync takes ${k.fsyncMs} ms against this machine's own ${k.baselineMs} ms${z >= 6 ? ` (${Math.round(z)} spreads slower)` : ""}`));
    }
    out.push(sig("memory", "canary-memory-pattern", "", k.memoryBad === 0 ? "ready" : "failed", k.memoryBad, "count", k.memoryBad === 0 ? "an 8 MiB pattern written over memory read back whole" : `${k.memoryBad} bytes of a memory pattern read back wrong`));
  }
  if (now.scrub !== undefined && now.scrub.files > 0) {
    // @satisfies 033-FR-017
    out.push(sig("storage", "scrub-corpus", "", now.scrub.bad === 0 ? "ready" : now.scrub.bad >= 2 ? "failed" : "at-risk", now.scrub.bad, "count", now.scrub.bad === 0 ? `${now.scrub.files} scrub files re-read with their checksums` : `${now.scrub.bad} of ${now.scrub.files} scrub files changed or went missing since they were written`));
  }
  return out;
};

const powerOf = (now: Facts, history: readonly Facts[]): Signal[] => {
  const out: Signal[] = [];
  const L = LIMITS.unsafe;
  for (const d of now.drives) {
    if (d.unsafeShutdowns === null) continue;
    const share = d.powerCycles !== null && d.powerCycles > 0 ? Math.min(1, d.unsafeShutdowns / d.powerCycles) : null;
    const byCount: State = share !== null && d.unsafeShutdowns >= L.atRiskCount && share >= L.atRiskShare ? "at-risk" : share !== null && d.unsafeShutdowns >= L.degradedCount && share >= L.degradedShare ? "degraded" : "ready";
    const delta = increase(now, history, (f) => driveOf(f, d.id)?.unsafeShutdowns ?? null);
    const byDelta: State = delta === null ? "ready" : byLimit(delta, L.degradedDelta, L.atRiskDelta);
    const state = rank(byCount) >= rank(byDelta) ? byCount : byDelta;
    out.push(sig("power", "unsafe-shutdowns", d.id, state, d.unsafeShutdowns, "count", `${d.unsafeShutdowns} unsafe shutdowns${d.powerCycles === null ? "" : ` in ${d.powerCycles} power cycles (${Math.round((share ?? 0) * 100)}%)`}${delta === null ? "" : `, ${delta} new in ${LIMITS.windowDays} days`}`));
  }
  if (now.uncleanBoots14d !== null) {
    // a drive that saw no power loss while the machine restarted uncommanded points away from the mains: a hang, a watchdog or a panic
    const seen = now.drives.map((d) => increase(now, history, (f) => driveOf(f, d.id)?.unsafeShutdowns ?? null));
    const noPowerLoss = now.uncleanBoots14d > 0 && seen.length > 0 && seen.every((x) => x !== null) && seen.every((x) => x === 0);
    out.push(sig("power", "unclean-boots-14d", "", byLimit(now.uncleanBoots14d, LIMITS.uncleanBoots14d.degraded, LIMITS.uncleanBoots14d.atRisk), now.uncleanBoots14d, "count", `${now.uncleanBoots14d} boots in 14 days followed a stop nobody commanded${now.uncleanKinds === undefined ? "" : ` (${now.uncleanKinds})`}${noPowerLoss ? `; the drive counted no new unsafe shutdown in ${LIMITS.windowDays} days, so the restarts were not a power cut (a hang, watchdog or panic)` : ""}`));
  }
  out.push(...continuitySignals(now));
  // @satisfies 033-FR-020
  if (now.pstoreRecords !== undefined && now.pstoreRecords !== null) out.push(sig("power", "pstore-records", "", now.pstoreRecords > 0 ? "at-risk" : "ready", now.pstoreRecords, "count", now.pstoreRecords > 0 ? `${now.pstoreRecords} records of a panic or a watchdog reset are kept in pstore: the last unclean boot was the kernel's own, not the mains` : "no record of a kernel panic or watchdog reset in pstore"));
  if (now.supply !== undefined && now.supply !== null) {
    const s = now.supply;
    out.push(sig("power", "mains", "", s.onMains === false ? "degraded" : "ready", s.onMains === null ? null : s.onMains ? 1 : 0, "bool", s.onMains === false ? "the machine is not on mains power" : "the machine is on mains power"));
    if (s.batteryPct !== null) out.push(sig("power", "battery", "", s.batteryPct <= 10 ? "at-risk" : s.batteryPct <= 25 ? "degraded" : "ready", s.batteryPct, "%", `the battery holds ${s.batteryPct}%`));
  }
  if (now.bootsSeen14d !== null) out.push(sig("power", "boots-14d", "", byLimit(now.bootsSeen14d, LIMITS.boots14d.degraded, LIMITS.boots14d.atRisk), now.bootsSeen14d, "count", `${now.bootsSeen14d} boots in 14 days`));
  return out;
};

const memoryOf = (now: Facts, history: readonly Facts[]): Signal[] => {
  const out: Signal[] = [];
  if (now.edacUncorrected !== null) out.push(sig("memory", "edac-uncorrected", "", now.edacUncorrected > 0 ? "failed" : "ready", now.edacUncorrected, "count", `${now.edacUncorrected} uncorrectable memory errors`));
  if (now.edacCorrected !== null) {
    const d = increase(now, history, (f) => f.edacCorrected), v = d ?? now.edacCorrected;
    out.push(sig("memory", "edac-corrected", "", byLimit(v, LIMITS.edacCorrected.degraded, LIMITS.edacCorrected.atRisk), now.edacCorrected, "count", `${now.edacCorrected} corrected memory errors${d === null ? "" : `, ${d} new in the window`}`));
  }
  if (now.mceLines14d !== null) out.push(sig("memory", "machine-checks-14d", "", byLimit(now.mceLines14d, LIMITS.mceLines.degraded, LIMITS.mceLines.atRisk), now.mceLines14d, "count", `${now.mceLines14d} machine-check events in the kernel journal in 14 days (a firmware error record counts once)${now.mceSample === undefined ? "" : `, for example: ${now.mceSample}`}`));
  if (now.oomKills !== null) { const d = increase(now, history, (f) => f.oomKills); out.push(sig("memory", "oom-kills", "", byLimit(d ?? 0, LIMITS.oomKills.degraded, LIMITS.oomKills.atRisk), now.oomKills, "count", `${now.oomKills} processes killed for memory${d === null ? "" : `, ${d} new in the window`}`)); }
  if (now.psi !== null) out.push(sig("memory", "memory-pressure", "", byLimit(now.psi.memFull300, LIMITS.psi.mem.degraded, LIMITS.psi.mem.atRisk), now.psi.memFull300, "%", `tasks fully stalled on memory ${now.psi.memFull300}% of the last 5 minutes`));
  return out;
};

const cpuOf = (now: Facts, history: readonly Facts[]): Signal[] => {
  const out: Signal[] = [];
  if (now.cpuTempC !== null && now.cpuTjmaxC !== null) {
    const recent = [...history.slice(-7), now].map((f) => (f.cpuTempC !== null && f.cpuTjmaxC !== null ? f.cpuTjmaxC - f.cpuTempC : null)).filter((x): x is number => x !== null).sort((a, b) => a - b);
    const margin = recent[Math.floor(recent.length / 2)] ?? now.cpuTjmaxC - now.cpuTempC;   // the median of the last two hours, so one burst is not a fault
    out.push(sig("cpu-thermal", "thermal-margin", "", margin <= LIMITS.marginC.atRisk ? "at-risk" : margin <= LIMITS.marginC.degraded ? "degraded" : "ready", margin, "C", `${margin} C below the chip's limit (median of the last readings; now ${now.cpuTempC} C)`));
  }
  if (now.throttleCount !== null) { const d = increase(now, history, (f) => f.throttleCount); out.push(sig("cpu-thermal", "throttle-events", "", byLimit(d ?? 0, LIMITS.throttleDelta.degraded, LIMITS.throttleDelta.atRisk), now.throttleCount, "count", `${now.throttleCount} thermal throttle events in total${d === null ? "" : `, ${d} new in the window`}`)); }
  if (now.psi !== null) out.push(sig("cpu-thermal", "cpu-pressure", "", byLimit(now.psi.cpuSome300, LIMITS.psi.cpu.degraded, LIMITS.psi.cpu.atRisk), now.psi.cpuSome300, "%", `tasks waiting for a cpu ${now.psi.cpuSome300}% of the last 5 minutes`));
  if (now.taint !== null && (now.taint & 16) !== 0) out.push(sig("cpu-thermal", "taint-machine-check", "", "at-risk", now.taint, "bits", "the kernel is tainted by a machine-check exception"));
  return out;
};

const networkOf = (now: Facts, history: readonly Facts[]): Signal[] => {
  const out: Signal[] = [];
  for (const n of now.nics) {
    if (n.carrier !== null) out.push(sig("network", "link", n.name, n.carrier ? "ready" : "degraded", n.carrier ? 1 : 0, "bool", n.carrier ? "link is up" : "no carrier"));
    const flaps = increase(now, history, (f) => f.nics.find((x) => x.name === n.name)?.carrierChanges ?? null);
    if (flaps !== null) out.push(sig("network", "link-flaps", n.name, byLimit(flaps, LIMITS.carrierFlaps.degraded, LIMITS.carrierFlaps.atRisk), flaps, "count", `${flaps} link changes in the window`));
    if (n.packets !== null && n.errors !== null && n.packets > 1000) { const r = n.errors / n.packets; out.push(sig("network", "error-ratio", n.name, byLimit(r, LIMITS.errorRatio.degraded, LIMITS.errorRatio.atRisk), r, "ratio", `${n.errors} errors in ${n.packets} packets`)); }
  }
  if (now.nics.length > 0 && now.nics.every((n) => n.carrier === false)) out.push(sig("network", "all-links-down", "", "at-risk", 0, "bool", "no physical interface has a link"));
  return out;
};

const clockOsOf = (now: Facts): Signal[] => {
  const out: Signal[] = [];
  if (now.ntpSynced !== null) out.push(sig("clock-os", "clock-synchronised", "", now.ntpSynced ? "ready" : "degraded", now.ntpSynced ? 1 : 0, "bool", now.ntpSynced ? "the clock is synchronised" : "the clock is not synchronised"));
  const rh = now.rehearsal;
  if (rh !== undefined) {
    // @satisfies 033-FR-015
    const slow = rh.bootSeconds !== null && rh.previousBootSeconds !== null && rh.bootSeconds > rh.previousBootSeconds * 1.5;
    const state: State = !rh.cleanStop || rh.missing.length > 2 ? "at-risk" : rh.missing.length > 0 || slow ? "degraded" : "ready";
    out.push(sig("clock-os", "reboot-rehearsal", "", state, rh.bootSeconds, "s", `the reboot rehearsal of ${rh.at.slice(0, 10)}: ${rh.cleanStop ? "the stop was seen as commanded" : "the stop was NOT seen as commanded"}, ${rh.missing.length === 0 ? "every daemon came back" : `${rh.missing.length} daemons did not come back (${rh.missing.slice(0, 3).join(", ")})`}${rh.bootSeconds === null ? "" : `, the boot took ${rh.bootSeconds} s${rh.previousBootSeconds === null ? "" : ` against ${rh.previousBootSeconds} s last time`}`}`));
  }
  if (now.failedUnits !== null) out.push(sig("clock-os", "failed-units", "", byLimit(now.failedUnits, LIMITS.failedUnits.degraded, LIMITS.failedUnits.atRisk), now.failedUnits, "count", `${now.failedUnits} failed systemd units`));
  return out;
};

const firmwareOf = (now: Facts): Signal[] => {
  const out: Signal[] = [];
  if (now.firmwareErrors14d !== null) out.push(sig("firmware", "firmware-errors-14d", "", byLimit(now.firmwareErrors14d, LIMITS.firmwareErrors.degraded, LIMITS.firmwareErrors.atRisk), now.firmwareErrors14d, "count", `${now.firmwareErrors14d} ACPI or firmware error lines in the kernel journal in 14 days`));
  if (now.taint !== null) out.push(sig("firmware", "taint-bios-workaround", "", (now.taint & 512) !== 0 ? "degraded" : "ready", now.taint, "bits", (now.taint & 512) !== 0 ? "the kernel works around a firmware bug" : "no firmware workaround flag"));
  return out;
};

/** Every signal of one reading, by component. */
export const signalsOf = (now: Facts, history: readonly Facts[]): readonly Signal[] => [...powerOf(now, history), ...storageOf(now, history), ...memoryOf(now, history), ...cpuOf(now, history), ...networkOf(now, history), ...clockOsOf(now), ...firmwareOf(now)];

/** Whether the ranks of a series are getting worse: the mean of the newest third against the oldest third. */
export const trendOf = (ranks: readonly number[]): Trend => {
  if (ranks.length < 6) return "unknown";
  const third = Math.floor(ranks.length / 3), mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
  const d = mean(ranks.slice(-third)) - mean(ranks.slice(0, third));
  return d >= 0.25 ? "rising" : d <= -0.25 ? "falling" : "steady";
};

const stateOf = (signals: readonly Signal[]): Seen => worstOf(signals.map((s) => s.state));

/** The report for a reading. `history` is oldest first and does not include `now`. */
// @satisfies 033-FR-001
// @satisfies 033-FR-002
// @satisfies 033-FR-003
// @satisfies 033-FR-010
export const judgeFacts = (now: Facts, history: readonly Facts[]): ReadinessReport => {
  const signals = signalsOf(now, history);
  const recent = history.slice(-24).map((h, i, all) => signalsOf(h, all.slice(0, i)));
  const components: ComponentVerdict[] = COMPONENTS.map((component) => {
    const mine = signals.filter((s) => s.component === component);
    const ranks = recent.map((r) => { const s = stateOf(r.filter((x) => x.component === component)); return s === "unknown" ? null : rank(s); }).filter((x): x is number => x !== null);
    const cur = stateOf(mine);
    return { component, state: cur, trend: cur === "unknown" ? "unknown" : trendOf([...ranks, rank(cur)]), signals: mine };
  });
  return { recordVersion: READINESS_REPORT_VERSION, at: now.at, overall: worstOf(components.map((c) => c.state)), components };
};
