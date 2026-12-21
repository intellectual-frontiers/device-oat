/** The domain, as sum types. A value of these types is either well-formed or cannot be constructed. */
import type { Bytes, Celsius, MachineId, Percent, RunId, Seconds } from "../core/brand.ts";

export type DiskKind = "nvme" | "ssd" | "hdd" | "usb" | "unknown";

/** What a disk is to this run. Only `test-target` may ever be erased, and only by `wipe-test`. */
export type DiskRole =
  | { readonly tag: "system" }          // holds the running operating system
  | { readonly tag: "boot-media" }      // the installer stick
  | { readonly tag: "test-target" }     // free to read-test; erasable on explicit confirmation
  | { readonly tag: "removable-other" };

export interface DiskIdentity {
  readonly name: string;                // "nvme0n1"
  readonly path: string;                // "/dev/nvme0n1"
  readonly kind: DiskKind;
  readonly sizeBytes: Bytes;
  readonly model: string;
  readonly serial: string;
  readonly firmware: string;
  readonly role: DiskRole;
}

export type SmartReading =
  | { readonly tag: "unavailable"; readonly why: string }
  | {
      readonly tag: "available";
      readonly overallPassed: boolean | null;
      readonly powerOnHours: number | null;
      readonly temperature: Celsius | null;
      readonly wearPercent: Percent | null;
      readonly reallocated: number;
      readonly pending: number;
      readonly uncorrectable: number;
      readonly reportedUncorrect: number;
      readonly crcErrors: number;
      readonly nvme: {
        readonly criticalWarning: number;
        readonly mediaErrors: number;
        readonly availableSpare: number | null;
        readonly spareThreshold: number;
        readonly unsafeShutdowns: number | null;
      };
      readonly warningTemperature: Celsius | null;   // the drive's own warning threshold, when it reports one
    };

/** The result of one test. NotRun and Aborted are different from Failed: they say nothing about the hardware's quality. */
export type Outcome<T> =
  | { readonly tag: "passed"; readonly data: T }
  | { readonly tag: "failed"; readonly data: T; readonly why: string }
  | { readonly tag: "not-run"; readonly why: string }
  | { readonly tag: "aborted"; readonly why: AbortReason };

export type AbortReason = "overheated" | "power-loss" | "operator" | "crashed";

export interface MemoryResult { readonly testedMiB: number; readonly passes: number; readonly seconds: Seconds }
export interface CpuResult { readonly seconds: Seconds; readonly peakCpu: Celsius | null; readonly minMHz: number | null; readonly throttleEvents: number | null }
export interface SurfaceResult { readonly writtenBytes: Bytes; readonly verifiedBytes: Bytes; readonly errorJobs: number; readonly sampled: boolean }

export interface ThermalSummary {
  readonly tjmax: Celsius;
  readonly tjmaxSource: "setting" | "kernel-crit" | "assumed-ryzen" | "default";
  readonly pauseLimit: Celsius;
  readonly abortLimit: Celsius;
  readonly peak: Celsius;
  readonly peakSensor: string;
  readonly pauses: number;
  readonly aborted: boolean;
  readonly driveMax: Celsius | null;
  readonly driveLimit: Celsius;
  readonly throttleEvents: number | null;
  readonly load?: { readonly avgLevel: number; readonly minLevel: number; readonly eased: boolean; readonly cap: number; readonly noSensor: boolean; readonly simulated: boolean; readonly fullRequested: boolean; readonly softCeiling: number };
}

export interface NicInfo { readonly name: string; readonly mac: string; readonly kind: "ethernet" | "wifi"; readonly link: boolean; readonly speedMbps: number | null; readonly driver: string }
export interface DimmInfo { readonly slot: string; readonly size: string; readonly type: string; readonly speed: string; readonly maker: string }

export interface Inventory {
  readonly collectedAt: string;
  readonly machineId: MachineId;
  readonly kernel: string;
  readonly system: { readonly manufacturer: string; readonly product: string; readonly version: string; readonly serial: string; readonly uuid: string; readonly chassis: string };
  readonly board: { readonly manufacturer: string; readonly product: string };
  readonly firmware: { readonly biosVersion: string; readonly biosDate: string; readonly uefi: boolean; readonly tpm: boolean };
  readonly cpu: { readonly model: string; readonly threads: number; readonly maxMHz: number | null; readonly virtualization: boolean };
  readonly memory: { readonly totalMiB: number; readonly dimms: readonly DimmInfo[] };
  readonly network: readonly NicInfo[];
  readonly graphics: readonly string[];
  readonly battery: boolean;
}

export interface DiskEvidence {
  readonly identity: DiskIdentity;
  readonly smart: SmartReading;
  readonly surface: Outcome<SurfaceResult>;
  readonly eraseMethod: string | null;
}

export interface KernelHealth { readonly errorLines: number; readonly machineChecks: number }

/** Everything known at the end of a run; `evaluate` turns it into a Report. */
export type Scope = "interrogate" | "full";   // interrogate is read-only: memory and CPU burn-in are simply out of scope

export interface Evidence {
  readonly runId: RunId;
  readonly scope: Scope;
  readonly inventory: Inventory;
  readonly disks: readonly DiskEvidence[];
  readonly memory: Outcome<MemoryResult>;
  readonly cpu: Outcome<CpuResult>;
  readonly thermal: ThermalSummary | null;
  readonly kernel: KernelHealth;
  readonly remote?: readonly Finding[];   // remote-management findings (installed machines only)
  readonly installOk: boolean | null;   // null = not applicable
  readonly vanished?: readonly { readonly kind: string; readonly id: string; readonly detail: string }[];   // parts seen before the run and missing later
}

export type FindingCode =
  | "smart-failed" | "selftest-failed" | "pending-sectors" | "uncorrectable-sectors" | "reallocated" | "nvme-critical" | "nvme-media-errors"
  | "wear-high" | "wear-moderate" | "surface-errors" | "disk-hot" | "disk-old" | "disk-crc" | "smart-missing" | "nvme-spare-low"
  | "memory-failed" | "cpu-failed" | "stopped-for-heat" | "hot-under-load" | "throttling" | "machine-check" | "kernel-errors"
  | "no-network-link" | "no-wired-port" | "low-ram" | "no-sensors" | "install-failed" | "memory-not-tested" | "memory-partial" | "cpu-not-tested" | "disk-not-tested" | "no-disks" | "component-vanished" | "load-reduced" | "simulated-temperature" | "not-remotely-manageable" | "remote-degraded" | "heat-outlier";

export type Subject = { readonly tag: "machine" } | { readonly tag: "disk"; readonly name: string };
export interface Finding { readonly severity: "fail" | "warn"; readonly code: FindingCode; readonly message: string; readonly subject: Subject }

export type DiskVerdict = "pass" | "warn" | "fail";
export type Verdict =
  | { readonly tag: "reuse" }
  | { readonly tag: "reuse-with-caution" }
  | { readonly tag: "reuse-new-disk" }
  | { readonly tag: "retest-cooling" }
  | { readonly tag: "retire" };

export interface DiskReport { readonly disk: DiskIdentity; readonly verdict: DiskVerdict; readonly findings: readonly Finding[] }
export interface Report {
  readonly runId: RunId;
  readonly machineId: MachineId;
  readonly finishedAt: string;
  readonly verdict: Verdict;
  readonly roleHint: string;
  readonly machineFindings: readonly Finding[];
  readonly disks: readonly DiskReport[];
  readonly evidence: Evidence;
}

export const verdictLabel = (v: Verdict): string => {
  switch (v.tag) {
    case "reuse": return "REUSE";
    case "reuse-with-caution": return "REUSE WITH CAUTION";
    case "reuse-new-disk": return "REUSE NEW DISK";
    case "retest-cooling": return "RETEST COOLING";
    case "retire": return "RETIRE";
  }
};
