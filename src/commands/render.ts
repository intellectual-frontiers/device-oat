/** Plain-text rendering of a Report, for the terminal and email. */
import { toGiB } from "../core/brand.ts";
import { assertNever } from "../core/result.ts";
import type { Finding, Outcome, Report, SmartReading } from "../domain/types.ts";
import { verdictLabel } from "../domain/types.ts";

const lines = (title: string, fs: readonly Finding[]): string[] => fs.map((x) => `  - ${title}: ${x.message}`);
const outcome = <T>(label: string, o: Outcome<T>): string => {
  switch (o.tag) {
    case "passed": return `  ${label}: passed`;
    case "failed": return `  ${label}: FAILED (${o.why})`;
    case "not-run": return `  ${label}: not run (${o.why})`;
    case "aborted": return o.why === "overheated" ? `  ${label}: NOT TESTED (stopped for heat)` : `  ${label}: aborted (${o.why})`;
    default: return assertNever(o, "Outcome");
  }
};

/** One line of SMART facts so a PASS can be audited: overall result, wear, spare, media errors, hours, temperature, unsafe shutdowns. */
const smartLine = (sm: SmartReading | undefined): string => {
  if (sm === undefined) return "not read";
  if (sm.tag === "unavailable") return `not read: ${sm.why}`;
  const n = sm.nvme;
  return [`overall ${sm.overallPassed === null ? "unknown" : sm.overallPassed ? "PASSED" : "FAILED"}`, sm.wearPercent === null ? null : `wear ${sm.wearPercent}%`, n.availableSpare === null ? null : `spare ${n.availableSpare}% (threshold ${n.spareThreshold}%)`, `media errors ${n.mediaErrors}`, `critical warning ${n.criticalWarning}`, sm.powerOnHours === null ? null : `${sm.powerOnHours} h powered on`, sm.temperature === null ? null : `${sm.temperature} C`, n.unsafeShutdowns === null ? null : `${n.unsafeShutdowns} unsafe shutdowns`, `reallocated ${sm.reallocated}, pending ${sm.pending}, uncorrectable ${sm.uncorrectable}`].filter((x): x is string => x !== null).join(", ");
};

export const renderReport = (r: Report): string => {
  const e = r.evidence, i = e.inventory;
  const out: string[] = [
    `DEVICE-OAT REPORT  ${r.machineId}    ${r.evidence.scope === "interrogate" ? "INTERROGATION ONLY (nothing was stress-tested)" : verdictLabel(r.verdict)}`,
    `Finished ${r.finishedAt}   run ${r.runId}`, "",
    r.evidence.scope === "interrogate" ? `NOT TESTED: this was a read-only look. Run device-ops oat test for a verdict. Findings so far: ${r.machineFindings.length + r.disks.reduce((n, d) => n + d.findings.length, 0)}.` : `RECOMMENDATION: ${verdictLabel(r.verdict)}  (suggested role: ${r.roleHint})`,
    ...lines("HARDWARE FAIL", r.machineFindings.filter((x) => x.severity === "fail")),
    ...lines("hardware warning", r.machineFindings.filter((x) => x.severity === "warn")),
    ...r.disks.flatMap((d) => lines(`disk ${d.disk.name} ${d.verdict.toUpperCase()}`, d.findings)), "",
    "MACHINE",
    `  ${i.system.manufacturer} ${i.system.product} ${i.system.version}   serial ${i.system.serial}`,
    `  board ${i.board.manufacturer} ${i.board.product}   BIOS ${i.firmware.biosVersion} (${i.firmware.biosDate})   ${i.firmware.uefi ? "UEFI" : "legacy BIOS"}   TPM ${i.firmware.tpm}`,
    `  CPU  ${i.cpu.model}   ${i.cpu.threads} threads   virtualization ${i.cpu.virtualization}`,
    `  RAM  ${i.memory.totalMiB} MiB: ${i.memory.dimms.filter((d) => !/No Module/.test(d.size) && d.size !== "").map((d) => `${d.slot} ${d.size} ${d.type} ${d.speed}`).join("; ")}`,
    `  NICs ${i.network.map((n) => `${n.name} ${n.mac} ${n.kind} ${n.link ? `link ${n.speedMbps ?? "?"} Mb/s` : "no link"}`).join("; ")}`,
    `  GPU  ${i.graphics.join("; ")}`, "", "TESTS",
    outcome("memory", e.memory), outcome("burn-in", e.cpu),
    e.thermal === null ? "  temperature: not monitored" : Number(e.thermal.peak) <= 0 ? "  temperature: NO SENSOR FOUND, heat protection was not active" : `  temperature: peak ${e.thermal.peak} C (${e.thermal.peakSensor}), chip limit ${e.thermal.tjmax} C (${e.thermal.tjmaxSource}), paused ${e.thermal.pauses}x${e.thermal.aborted ? ", STOPPED FOR HEAT" : ""}`,
    ...(e.thermal?.load === undefined ? [] : [`  load applied: ${e.thermal.load.noSensor ? (e.thermal.load.fullRequested ? "full (no sensor, full load requested)" : "fixed 50% (no temperature sensor)") : `average ${e.thermal.load.avgLevel}% of full, lowest ${e.thermal.load.minLevel}%${e.thermal.load.eased ? " (the CPU was eased off to stay under " + e.thermal.load.softCeiling + " C)" : " (never needed easing)"}`}${e.thermal.load.simulated ? "  SIMULATED TEMPERATURE, NOT A REAL HEAT TEST" : ""}`]),
    `  kernel log: ${e.kernel.errorLines} hardware/storage error lines, ${e.kernel.machineChecks} machine checks`, "", "DISKS",
    ...r.disks.flatMap((d) => [
      `  ${d.disk.name}  ${d.verdict.toUpperCase()}  ${d.disk.kind.toUpperCase()}  ${toGiB(d.disk.sizeBytes).toFixed(1)} GiB  ${d.disk.model} ${d.disk.serial}  role ${d.disk.role.tag}`,
      `    SMART ${smartLine(e.disks.find((x) => x.identity.name === d.disk.name)?.smart)}`,
    ]),
    ...(r.disks.length === 0 ? ["  (no disks found)"] : []),
  ];
  return out.join("\n");
};
