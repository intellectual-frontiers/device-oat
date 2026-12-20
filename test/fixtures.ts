import { bytes, celsius, machineId, newRunId, percent, seconds } from "../src/core/brand.ts";
import type { DiskEvidence, Evidence, SmartReading, ThermalSummary } from "../src/domain/types.ts";

export const goodSmart: Extract<SmartReading, { tag: "available" }> = {
  tag: "available", overallPassed: true, powerOnHours: 9000, temperature: celsius(40), wearPercent: percent(5),
  reallocated: 0, pending: 0, uncorrectable: 0, reportedUncorrect: 0, crcErrors: 0,
  nvme: { criticalWarning: 0, mediaErrors: 0, availableSpare: 100, spareThreshold: 10, unsafeShutdowns: 1 }, warningTemperature: null,
};

export const disk = (smart: SmartReading = goodSmart): DiskEvidence => ({
  identity: { name: "nvme0n1", path: "/dev/nvme0n1", kind: "nvme", sizeBytes: bytes(500_000_000_000), model: "GOOD", serial: "S1", firmware: "", role: { tag: "system" } },
  smart, surface: { tag: "passed", data: { writtenBytes: bytes(1), verifiedBytes: bytes(1), errorJobs: 0, sampled: false } }, eraseMethod: null,
});

export const thermal = (o: Partial<ThermalSummary> = {}): ThermalSummary => ({
  tjmax: celsius(100), tjmaxSource: "default", pauseLimit: celsius(90), abortLimit: celsius(97), peak: celsius(70), peakSensor: "coretemp/Package id 0",
  pauses: 0, aborted: false, driveMax: null, driveLimit: celsius(70), throttleEvents: 0, ...o,
});

export const evidence = (o: Partial<Evidence> = {}): Evidence => ({
  runId: newRunId(), scope: "full",
  inventory: {
    collectedAt: "2026-12-20T00:00:00Z", machineId: machineId("T123"), kernel: "6.12", system: { manufacturer: "Intel", product: "NUC8", version: "", serial: "T123", uuid: "", chassis: "" },
    board: { manufacturer: "", product: "" }, firmware: { biosVersion: "", biosDate: "", uefi: true, tpm: true },
    cpu: { model: "i5", threads: 8, maxMHz: null, virtualization: true }, memory: { totalMiB: 16000, dimms: [] },
    network: [{ name: "eno1", mac: "aa", kind: "ethernet", link: true, speedMbps: 1000, driver: "e1000e" }], graphics: [], battery: false,
  },
  disks: [disk()],
  memory: { tag: "passed", data: { testedMiB: 8000, passes: 2, seconds: seconds(100) } },
  cpu: { tag: "passed", data: { seconds: seconds(1800), peakCpu: celsius(70), minMHz: 2000, throttleEvents: 0 } },
  thermal: thermal(), kernel: { errorLines: 0, machineChecks: 0 }, installOk: null, ...o,
});
