/** The one data feed behind `device-oat top`, `status --json` and the AI: a plain snapshot, no terminal knowledge. */
export type Phase = "idle" | "ready" | "testing" | "finished" | "crashed";
export interface DiskRow { readonly name: string; readonly size: string; readonly model: string; readonly role: string; readonly tempC: number | null }
export interface NicRow { readonly name: string; readonly up: boolean; readonly speed: string; readonly addr: string }
export interface FindingRow { readonly severity: "fail" | "warn"; readonly code: string; readonly message: string }
export interface OtelStats {
  readonly up: boolean; readonly series: number; readonly names: number; readonly scrapeMs: number | null;
  readonly stored: { readonly logs: number; readonly metrics: number; readonly traces: number }; readonly lastWriteAgeS: number | null;
  readonly loadFromProm: number | null; readonly cpuTempFromProm: number | null;
}
export interface MailStats { readonly sent: number; readonly queued: number; readonly rejected: number; readonly waiting: number }
export interface HeatInfo { readonly state: string; readonly level: number; readonly cap: number; readonly tempC: number | null; readonly soft: number; readonly tjmax: number; readonly boostOff: boolean; readonly simulated: boolean; readonly noSensor: boolean; readonly avgLevel: number; readonly running: boolean }
export interface Snapshot {
  readonly at: number; readonly host: string; readonly addrs: readonly string[]; readonly uptime: string;
  readonly phase: Phase; readonly step: string; readonly stepIndex: number; readonly stepTotal: number;
  readonly elapsedS: number | null; readonly boundS: number | null; readonly attempt: number; readonly verdict: string | null;
  readonly heartbeatAgeS: number | null;
  readonly cpu: { readonly tempC: number | null; readonly load1: number; readonly threads: number; readonly tempHist: readonly number[]; readonly loadHist: readonly number[]; readonly throttle: number | null };
  readonly mem: { readonly totalMiB: number; readonly freeMiB: number; readonly freeHist: readonly number[] };
  readonly disks: readonly DiskRow[]; readonly nics: readonly NicRow[];
  readonly remote: { readonly ssh: boolean; readonly collector: boolean; readonly metrics: boolean; readonly watchAccount: boolean; readonly loginSeen: boolean | null; readonly mailPending: number };
  readonly heat: HeatInfo | null;
  readonly otel: OtelStats; readonly mail: MailStats;
  readonly findings: readonly FindingRow[]; readonly log: readonly string[];
}
