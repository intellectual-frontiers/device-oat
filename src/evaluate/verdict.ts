/** Pure evaluation: Evidence in, Report out. No I/O. Rules are ported from the shell-based triage-usb evaluator. */
import { toGiB } from "../core/brand.ts";
import { assertNever } from "../core/result.ts";
import type { DiskEvidence, DiskReport, DiskVerdict, Evidence, Finding, FindingCode, Report, Subject, Verdict } from "../domain/types.ts";

const f = (severity: Finding["severity"], code: FindingCode, message: string, subject: Subject): Finding => ({ severity, code, message, subject });

// @satisfies 001-FR-004
export const evaluateDisk = (d: DiskEvidence, scope: Evidence["scope"] = "full"): DiskReport => {
  const subject: Subject = { tag: "disk", name: d.identity.name };
  const out: Finding[] = [];
  const s = d.smart;
  switch (s.tag) {
    case "unavailable":
      out.push(f("warn", "smart-missing", "no SMART data (USB bridge or virtual disk?)", subject));
      break;
    case "available": {
      if (s.overallPassed === false) out.push(f("fail", "smart-failed", "SMART overall health FAILED", subject));
      if (s.pending > 0) out.push(f("fail", "pending-sectors", `${s.pending} pending sectors`, subject));
      if (s.uncorrectable > 0) out.push(f("fail", "uncorrectable-sectors", `${s.uncorrectable} uncorrectable sectors`, subject));
      if (s.reallocated >= 50) out.push(f("fail", "reallocated", `${s.reallocated} reallocated sectors`, subject));
      else if (s.reallocated > 0) out.push(f("warn", "reallocated", `${s.reallocated} reallocated sectors`, subject));
      if ((s.nvme.criticalWarning & ~0x02) !== 0) out.push(f("fail", "nvme-critical", "NVMe critical warning flags set (spare, reliability, read-only or backup-power)", subject));
      else if (s.nvme.criticalWarning !== 0) out.push(f("warn", "disk-hot", "NVMe reports a temperature warning", subject));   // bit 1 alone is heat, not a failing drive
      if (s.nvme.mediaErrors > 0) out.push(f("fail", "nvme-media-errors", `${s.nvme.mediaErrors} NVMe media errors`, subject));
      if (s.reportedUncorrect > 0) out.push(f("warn", "uncorrectable-sectors", `${s.reportedUncorrect} reported uncorrectable errors`, subject));
      if (s.crcErrors > 0) out.push(f("warn", "disk-crc", `${s.crcErrors} interface CRC errors (cable or port)`, subject));
      const wear = s.wearPercent ?? 0;
      if (wear >= 90) out.push(f("fail", "wear-high", `wear ${wear}% used`, subject));
      else if (wear >= 70) out.push(f("warn", "wear-moderate", `wear ${wear}% used`, subject));
      if ((s.powerOnHours ?? 0) >= 40_000) out.push(f("warn", "disk-old", `${s.powerOnHours} power-on hours (about ${Math.floor(((s.powerOnHours ?? 0) / 8760) * 10) / 10} years)`, subject));
      if (s.nvme.availableSpare !== null && s.nvme.spareThreshold > 0 && s.nvme.availableSpare < s.nvme.spareThreshold)
        out.push(f("warn", "nvme-spare-low", `NVMe spare capacity below its threshold (${s.nvme.availableSpare}%)`, subject));
      if ((s.temperature ?? 0) >= 70) out.push(f("warn", "disk-hot", `disk at ${s.temperature} C`, subject));
      break;
    }
    default: assertNever(s, "SmartReading");
  }
  switch (d.surface.tag) {
    case "failed": out.push(f("fail", "surface-errors", "write/verify errors in the surface test", subject)); break;
    case "passed": break;
    case "not-run": case "aborted": if (scope === "full") out.push(f("warn", "disk-not-tested", `the surface read test did not complete (${d.surface.why}); this disk is NOT proven good`, subject)); break;
    default: assertNever(d.surface, "surface Outcome");
  }
  const verdict: DiskVerdict = out.some((x) => x.severity === "fail") ? "fail" : out.length > 0 ? "warn" : "pass";
  return { disk: d.identity, verdict, findings: out };
};

const machineFindings = (e: Evidence): { readonly findings: readonly Finding[]; readonly heatStop: boolean } => {
  const m: Subject = { tag: "machine" };
  const out: Finding[] = [];
  const heatStop = e.thermal?.aborted === true;

  // Memory and CPU: a run stopped for heat says nothing about memory or CPU quality, so it is reported as not tested.
  switch (e.memory.tag) {
    case "failed": out.push(f("fail", "memory-failed", `memory test FAILED: ${e.memory.why}`, m)); break;
    case "not-run": if (e.scope === "full") out.push(f("warn", "memory-not-tested", `memory test did not run: ${e.memory.why}`, m)); break;
    case "passed": if (e.memory.data.passes === 0) out.push(f("warn", "memory-partial", `memory test reached its time limit before finishing all passes: ${e.memory.data.testedMiB} MiB covered for ${Math.round(e.memory.data.seconds / 60)} min with no errors, but this is not a full memory test`, m)); break;
    case "aborted": if (e.memory.why !== "overheated") out.push(f("warn", "memory-not-tested", `memory test aborted: ${e.memory.why}`, m)); break;
    default: assertNever(e.memory, "memory Outcome");
  }
  switch (e.cpu.tag) {
    case "failed": out.push(f("fail", "cpu-failed", `CPU/memory stress run failed: ${e.cpu.why}`, m)); break;
    case "not-run": if (e.scope === "full") out.push(f("warn", "cpu-not-tested", `CPU burn-in did not run: ${e.cpu.why}`, m)); break;
    case "aborted": if (e.cpu.why !== "overheated") out.push(f("warn", "cpu-not-tested", `CPU burn-in aborted: ${e.cpu.why}`, m)); break;
    case "passed": break;
    default: assertNever(e.cpu, "cpu Outcome");
  }
  const t = e.thermal;
  if (t === null) out.push(f("warn", "no-sensors", "no temperature monitoring ran, so overheating could not be checked", m));
  else {
    if (heatStop) out.push(f("fail", "stopped-for-heat", `the CPU stayed at or above ${t.abortLimit} C (chip limit ${t.tjmax} C, sensor ${t.peakSensor}); tests stopped. Fix cooling (fans, dust, paste) and retest`, m));
    else if (t.peak === 0) out.push(f("warn", "no-sensors", "no CPU temperature readings on this machine, so overheating could not be checked", m));
    else if (t.pauses > 0) out.push(f("warn", "hot-under-load", `overheated: peak ${t.peak} C, tests paused ${t.pauses} time(s). Clean fans and dust, check the heatsink and paste`, m));
    else if (t.peak >= t.tjmax - 10) out.push(f("warn", "hot-under-load", `hot under load: CPU ${t.peak} C (chip limit ${t.tjmax} C). Check fans, dust and paste`, m));
    const L = t.load;
    if (L !== undefined) {
      if (L.simulated) out.push(f("warn", "simulated-temperature", "a SIMULATED temperature was used: this was not a real heat test", m));
      if (L.noSensor && !L.fullRequested) out.push(f("warn", "load-reduced", "no temperature sensor: the CPU was tested at a fixed moderate load (50%), not full load", m));
      else if (L.eased && L.avgLevel < 75 && !heatStop) out.push(f("warn", "load-reduced", `passed at reduced load: the CPU had to be eased to ${L.minLevel}% and averaged ${L.avgLevel}% of full load (comfort limit ${L.softCeiling} C). ${Number(t.peak) >= L.softCeiling + 3 ? "Cooling is weak: check dust, fan, heatsink and paste" : "The chip stayed well inside its own limit; the test simply ran gentler than designed. Clean the fan and vents if you want a full-load result"}`, m));
      else if (L.cap < 100) out.push(f("warn", "load-reduced", `the previous run lost power during the burn-in, so this run was capped at ${L.cap}% load`, m));
    }
    if (!heatStop && (t.throttleEvents ?? 0) > 0) out.push(f("warn", "throttling", `CPU thermal throttling ${t.throttleEvents} times`, m));
    if (t.driveMax !== null && t.driveMax >= t.driveLimit) out.push(f("warn", "disk-hot", `a drive reached ${t.driveMax} C (its warning limit is ${t.driveLimit} C). Check airflow around the drive`, m));
  }
  if (e.kernel.machineChecks > 0) out.push(f("fail", "machine-check", `${e.kernel.machineChecks} machine-check (hardware error) events in the kernel log`, m));
  if (e.kernel.errorLines > 0) out.push(f("warn", "kernel-errors", `${e.kernel.errorLines} storage or hardware error lines in the kernel log`, m));
  const wired = e.inventory.network.filter((n) => n.kind === "ethernet");
  if (wired.length === 0) out.push(f("warn", "no-wired-port", "no wired network port", m));
  else if (!wired.some((n) => n.link)) out.push(f("warn", "no-network-link", "no network link detected on any wired port", m));
  if (e.inventory.memory.totalMiB > 0 && e.inventory.memory.totalMiB < 3800) out.push(f("warn", "low-ram", `only ${e.inventory.memory.totalMiB} MiB of RAM`, m));
  out.push(...(e.remote ?? []));
  if (e.scope === "full" && e.disks.length === 0) out.push(f("warn", "no-disks", "no disk was listed, so no disk was tested (the disk listing may have failed)", m));
  for (const v of e.vanished ?? []) out.push(f("fail", "component-vanished", `${v.kind} ${v.detail || v.id} was present before the tests and disappeared during them`, m));
  return { findings: out, heatStop };
};

const roleHint = (e: Evidence, v: Verdict): string => {
  switch (v.tag) {
    case "retire": return "do not deploy";
    case "retest-cooling": return "unknown until retested: fix cooling, then run the tests again";
    default: {
      const ram = e.inventory.memory.totalMiB;
      if (ram >= 15_000 && e.inventory.cpu.threads >= 4) return `general server or build host (${Math.floor(ram / 1024)} GiB RAM, ${e.inventory.cpu.threads} threads)`;
      if (ram >= 7_500) return `light services or utility box (${Math.floor(ram / 1024)} GiB RAM)`;
      return `edge, DNS, or monitoring only (${Math.floor((ram / 1024) * 10) / 10} GiB RAM)`;
    }
  }
};

export const evaluate = (e: Evidence, finishedAt: string = new Date().toISOString()): Report => {
  const { findings, heatStop } = machineFindings(e);
  const disks = e.disks.map((d) => evaluateDisk(d, e.scope));
  const anyFail = findings.some((x) => x.severity === "fail" && x.code !== "stopped-for-heat");
  const healthyDisks = disks.filter((d) => d.verdict !== "fail").length;
  const verdict: Verdict =
    anyFail ? { tag: "retire" }
    : heatStop ? { tag: "retest-cooling" }
    : e.disks.length > 0 && healthyDisks === 0 ? { tag: "reuse-new-disk" }
    : findings.length > 0 || disks.some((d) => d.verdict !== "pass") ? { tag: "reuse-with-caution" }
    : { tag: "reuse" };
  return { runId: e.runId, machineId: e.inventory.machineId, finishedAt, verdict, roleHint: roleHint(e, verdict), machineFindings: findings, disks, evidence: e };
};

export const describeDiskSize = (d: DiskReport): string => `${(Math.round(toGiB(d.disk.sizeBytes) * 10) / 10).toFixed(1)} GiB`;
