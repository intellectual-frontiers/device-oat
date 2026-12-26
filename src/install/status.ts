/**
 * The typed status of a device (spec 032 FR-010): what a gatherer needs to decide whether to trust, upgrade or look at it, read from the ledger so it is the same as what a SQL client sees, plus the live facts the ledger cannot hold (units, the mail queue, a pending upgrade). `root status` prints it as `deviceStatus` in `status --json`.
 *
 * @module
 */
import { LEDGER_CONTRACT_VERSION } from "../ledger/contract.ts";
import { querySql } from "../ledger/ledger.ts";
import { VERSION } from "../version.ts";
import { err, ok, type Result } from "../core/result.ts";

export const DEVICE_STATUS_VERSION = 2;
/** What `systemctl is-active` said of a unit: active, inactive, failed, ... or empty where it could not be asked. */
export interface UnitStates { readonly collector: string; readonly ssh: string; readonly deviceQuery: string }
/** The facts only the running machine knows. */
export interface LiveFacts { readonly units: UnitStates; readonly mailQueue: number; /** The release an upgrade check found and has not installed; empty if none. */ readonly pendingUpgrade: string }
export const noLiveFacts: LiveFacts = { units: { collector: "", ssh: "", deviceQuery: "" }, mailQueue: 0, pendingUpgrade: "" };
export interface LastRun { /** Empty when no acceptance run has finished. */ readonly runId: string; readonly verdict: string; readonly finishedAt: string }
export interface DeviceStatus {
  readonly recordVersion: typeof DEVICE_STATUS_VERSION;
  readonly deviceOpsVersion: string;
  readonly ledgerContractVersion: number;
  /** ISO time evidence was last ingested; empty if never. */
  readonly evidenceIngestedAt: string;
  /** ISO time of the newest control result (the last comply run); empty if none. */
  readonly lastControlAt: string;
  readonly failingControls: number;
  readonly unknownControls: number;
  /** ISO time the device-query certificate ends; empty if none. */
  readonly tlsNotAfter: string;
  readonly lastAcceptance: LastRun;
  readonly units: UnitStates;
  readonly mailQueue: number;
  readonly pendingUpgrade: string;
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const count = (v: unknown): number => (typeof v === "number" ? v : 0);

/** The status from a ledger file and the live facts; empty facts where the ledger cannot be read, never a throw. */
// @satisfies 032-FR-010
export const deviceStatus = (ledgerPath: string, live: LiveFacts = noLiveFacts): DeviceStatus => {
  const meta = new Map<string, string>(); let last = "", failing = 0, unknown = 0, run: LastRun = { runId: "", verdict: "", finishedAt: "" };
  try {
    for (const r of querySql(ledgerPath, "select key, value from device_meta")) meta.set(text(r["key"]), text(r["value"]));
    last = text(querySql(ledgerPath, "select max(at) as at from device_controls")[0]?.["at"]);
    failing = count(querySql(ledgerPath, "select count(*) as n from device_failing where result = 'fail'")[0]?.["n"]);
    unknown = count(querySql(ledgerPath, "select count(*) as n from device_failing where result = 'unknown'")[0]?.["n"]);
    const r = querySql(ledgerPath, "select run_id, verdict, finished_at from device_runs where finished_at is not null order by finished_at desc limit 1")[0];
    if (r !== undefined) run = { runId: text(r["run_id"]), verdict: text(r["verdict"]), finishedAt: text(r["finished_at"]) };
  } catch { /* no ledger yet: empty facts */ }
  return { recordVersion: DEVICE_STATUS_VERSION, deviceOpsVersion: VERSION, ledgerContractVersion: LEDGER_CONTRACT_VERSION, evidenceIngestedAt: meta.get("evidence_ingested_at") ?? "", lastControlAt: last, failingControls: failing, unknownControls: unknown, tlsNotAfter: meta.get("tls_not_after") ?? "", lastAcceptance: run, units: live.units, mailQueue: live.mailQueue, pendingUpgrade: live.pendingUpgrade };
};

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Parses the `deviceStatus` block of `root status --json`; the error names the field. */
export const parseDeviceStatus = (v: unknown): Result<DeviceStatus, string> => {
  if (!isObj(v)) return err("deviceStatus is not an object");
  if (v["recordVersion"] !== DEVICE_STATUS_VERSION) return err(`deviceStatus.recordVersion ${String(v["recordVersion"])} is not understood`);
  for (const k of ["deviceOpsVersion", "evidenceIngestedAt", "lastControlAt", "tlsNotAfter", "pendingUpgrade"]) if (typeof v[k] !== "string") return err(`deviceStatus.${k} must be a string`);
  for (const k of ["ledgerContractVersion", "failingControls", "unknownControls", "mailQueue"]) if (typeof v[k] !== "number") return err(`deviceStatus.${k} must be a number`);
  const lr = v["lastAcceptance"], un = v["units"];
  if (!isObj(lr) || !["runId", "verdict", "finishedAt"].every((k) => typeof lr[k] === "string")) return err("deviceStatus.lastAcceptance is wrong");
  if (!isObj(un) || !["collector", "ssh", "deviceQuery"].every((k) => typeof un[k] === "string")) return err("deviceStatus.units is wrong");
  return ok({ recordVersion: DEVICE_STATUS_VERSION, deviceOpsVersion: text(v["deviceOpsVersion"]), ledgerContractVersion: count(v["ledgerContractVersion"]), evidenceIngestedAt: text(v["evidenceIngestedAt"]), lastControlAt: text(v["lastControlAt"]), failingControls: count(v["failingControls"]), unknownControls: count(v["unknownControls"]), tlsNotAfter: text(v["tlsNotAfter"]), lastAcceptance: { runId: text(lr["runId"]), verdict: text(lr["verdict"]), finishedAt: text(lr["finishedAt"]) }, units: { collector: text(un["collector"]), ssh: text(un["ssh"]), deviceQuery: text(un["deviceQuery"]) }, mailQueue: count(v["mailQueue"]), pendingUpgrade: text(v["pendingUpgrade"]) });
};
