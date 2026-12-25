/**
 * The vocabulary of continuous operational readiness (spec 033): components, states, signals, and the one typed report every output is made from.
 *
 * @module
 */

import type { JobFit } from "./jobs.ts";

export const COMPONENTS = ["power", "storage", "memory", "cpu-thermal", "network", "clock-os", "firmware"] as const;
export type Component = (typeof COMPONENTS)[number];

/** Ordered from good to bad. */
export const STATES = ["ready", "degraded", "at-risk", "failed"] as const;
export type State = (typeof STATES)[number];
/** A component none of whose signals could be read is `unknown`: it counts neither for nor against the device. */
export type Seen = State | "unknown";

export const isState = (v: unknown): v is State => STATES.some((s) => s === v);
export const isSeen = (v: unknown): v is Seen => v === "unknown" || isState(v);
export const isComponent = (v: unknown): v is Component => COMPONENTS.some((c) => c === v);

export const rank = (s: State): number => STATES.indexOf(s);
/** The worse of two states. */
export const worseOf = (a: State, b: State): State => (rank(a) >= rank(b) ? a : b);
/** The worst of many; `unknown` where there is nothing to judge. Unknown entries are ignored. */
export const worstOf = (xs: readonly Seen[]): Seen => {
  let best: State | null = null;
  for (const x of xs) if (x !== "unknown") best = best === null ? x : worseOf(best, x);
  return best ?? "unknown";
};

/** One thing read and what it says. */
export interface Signal {
  readonly id: string;
  readonly component: Component;
  /** The drive, interface or unit it is about; empty for the machine. */
  readonly subject: string;
  readonly state: State;
  readonly value: number | null;
  readonly unit: string;
  readonly note: string;
}

export type Trend = "rising" | "steady" | "falling" | "unknown";
export const isTrend = (v: unknown): v is Trend => v === "rising" || v === "steady" || v === "falling" || v === "unknown";

/** `note` says why the state differs from what the signals show now (a state held by hysteresis); empty when it does not. */
export interface ComponentVerdict { readonly component: Component; readonly state: Seen; readonly trend: Trend; readonly signals: readonly Signal[]; readonly note?: string }

export const READINESS_REPORT_VERSION = 1;
export interface ReadinessReport {
  readonly recordVersion: typeof READINESS_REPORT_VERSION;
  readonly at: string;
  readonly overall: Seen;
  readonly components: readonly ComponentVerdict[];
  /** Each job of jobs.json judged against the components (spec 033 FR-018); absent where there is no jobs file. */
  readonly jobs?: readonly JobFit[];
}

/** NIST SP 800-53 Rev. 5 control each component evidences (OSCAL findings). */
export const NIST_OF: Readonly<Record<Component, string>> = { power: "pe-11", storage: "si-13", memory: "si-13", "cpu-thermal": "pe-14", network: "si-4", "clock-os": "au-8", firmware: "si-2" };

/** What was read from one drive. */
export interface DriveFacts {
  readonly id: string;
  readonly smartOk: boolean | null;
  readonly wearPct: number | null;
  readonly spare: number | null;
  readonly spareThreshold: number | null;
  readonly criticalWarning: number;
  readonly mediaErrors: number;
  readonly unsafeShutdowns: number | null;
  readonly powerCycles: number | null;
  readonly powerOnHours: number | null;
  readonly reallocated: number;
  readonly pending: number;
  readonly uncorrectable: number;
  readonly crcErrors: number;
  readonly tempC: number | null;
}
export interface NicFacts { readonly name: string; readonly carrier: boolean | null; readonly carrierChanges: number | null; readonly packets: number | null; readonly errors: number | null }
export interface PsiFacts { readonly cpuSome300: number; readonly memFull300: number; readonly ioFull300: number }

/** Everything a run read, raw. `null` means the source could not be read. Cumulative counters are as the machine reports them. */
export interface Facts {
  readonly recordVersion: 1;
  readonly at: string;
  readonly bootId: string;
  readonly drives: readonly DriveFacts[];
  readonly rootReadOnly: boolean | null;
  readonly rootFreePct: number | null;
  readonly edacCorrected: number | null;
  readonly edacUncorrected: number | null;
  readonly mceLines14d: number | null;
  readonly oomKills: number | null;
  readonly psi: PsiFacts | null;
  readonly cpuTempC: number | null;
  readonly cpuTjmaxC: number | null;
  readonly throttleCount: number | null;
  readonly nics: readonly NicFacts[];
  readonly ntpSynced: boolean | null;
  readonly failedUnits: number | null;
  readonly taint: number | null;
  readonly firmwareErrors14d: number | null;
  readonly bootsSeen14d: number | null;
  readonly uncleanBoots14d: number | null;
  /** How the unclean boots ended, as the boot ledger names them (for example `unclean-idle 1, unclean-busy 1`); absent in older readings. */
  readonly uncleanKinds?: string;
  /** Every boot of the last 30 days with whether it followed a stop nobody commanded (spec 033 FR-011); absent in older readings. */
  /** The canaries of this run and the machine's own baseline for the fsync one (spec 033 FR-012). */
  readonly canary?: { readonly fsyncMs: number; readonly checksumOk: boolean; readonly memoryBad: number; readonly baselineMs: number | null; readonly baselineMadMs: number | null };
  /** The scrub corpus of this run (spec 033 FR-017). */
  readonly scrub?: { readonly files: number; readonly bad: number };
  /** The first machine-check line of the kernel journal, so a person can read what the count counts. */
  readonly mceSample?: string;
  /** The last reboot rehearsal (spec 033 FR-015). */
  readonly rehearsal?: { readonly at: string; readonly bootSeconds: number | null; readonly cleanStop: boolean; readonly missing: readonly string[]; readonly previousBootSeconds: number | null };
  /** Records the kernel left in persistent storage after a panic or a watchdog reset (pstore); the cause of a reset nothing else logged (spec 033 FR-020). */
  readonly pstoreRecords?: number | null;
  /** Errors the file systems counted (ext4 `errors_count`); null where no file system counts them. */
  readonly fsErrors?: number | null;
  /** The mains and the battery of a machine that has them (spec 033 FR-020). */
  readonly supply?: { readonly onMains: boolean | null; readonly batteryPct: number | null } | null;
  /** Cumulative disk work: completed operations and milliseconds the disks were busy (spec 033 FR-020). */
  readonly io?: { readonly ios: number; readonly busyMs: number } | null;
  readonly bootTimes?: readonly { readonly at: string; readonly unclean: boolean }[];
}
