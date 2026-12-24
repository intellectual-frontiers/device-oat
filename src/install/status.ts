/**
 * The estate part of `root status` (spec 032 FR-010): typed facts about the device that a gatherer needs to decide whether to trust, upgrade or look at it, read from the ledger so they are the same as what a SQL client sees.
 *
 * @module
 */
import { LEDGER_CONTRACT_VERSION } from "../ledger/contract.ts";
import { querySql } from "../ledger/ledger.ts";
import { VERSION } from "../version.ts";
import { err, ok, type Result } from "../core/result.ts";

export const ESTATE_STATUS_VERSION = 1;
export interface EstateStatus {
  readonly recordVersion: typeof ESTATE_STATUS_VERSION;
  readonly deviceOpsVersion: string;
  readonly ledgerContractVersion: number;
  /** ISO time evidence was last ingested; empty if never. */
  readonly evidenceIngestedAt: string;
  /** ISO time of the newest control result; empty if none. */
  readonly lastControlAt: string;
  readonly failingControls: number;
  readonly unknownControls: number;
  /** ISO time the device-query certificate ends; empty if none. */
  readonly tlsNotAfter: string;
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const count = (v: unknown): number => (typeof v === "number" ? v : 0);

/** The status from a ledger file; empty facts where the ledger cannot be read, never a throw. */
// @satisfies 032-FR-010
export const estateStatus = (ledgerPath: string): EstateStatus => {
  const meta = new Map<string, string>(); let last = "", failing = 0, unknown = 0;
  try {
    for (const r of querySql(ledgerPath, "select key, value from oat_meta")) meta.set(text(r["key"]), text(r["value"]));
    last = text(querySql(ledgerPath, "select max(at) as at from oat_controls")[0]?.["at"]);
    failing = count(querySql(ledgerPath, "select count(*) as n from oat_failing where result = 'fail'")[0]?.["n"]);
    unknown = count(querySql(ledgerPath, "select count(*) as n from oat_failing where result = 'unknown'")[0]?.["n"]);
  } catch { /* no ledger yet: empty facts */ }
  return { recordVersion: ESTATE_STATUS_VERSION, deviceOpsVersion: VERSION, ledgerContractVersion: LEDGER_CONTRACT_VERSION, evidenceIngestedAt: meta.get("evidence_ingested_at") ?? "", lastControlAt: last, failingControls: failing, unknownControls: unknown, tlsNotAfter: meta.get("tls_not_after") ?? "" };
};

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Parses the `estate` block of `root status --json`; the error names the field. */
export const parseEstateStatus = (v: unknown): Result<EstateStatus, string> => {
  if (!isObj(v)) return err("estate is not an object");
  if (v["recordVersion"] !== ESTATE_STATUS_VERSION) return err(`estate.recordVersion ${String(v["recordVersion"])} is not understood`);
  for (const k of ["deviceOpsVersion", "evidenceIngestedAt", "lastControlAt", "tlsNotAfter"]) if (typeof v[k] !== "string") return err(`estate.${k} must be a string`);
  for (const k of ["ledgerContractVersion", "failingControls", "unknownControls"]) if (typeof v[k] !== "number") return err(`estate.${k} must be a number`);
  return ok({ recordVersion: ESTATE_STATUS_VERSION, deviceOpsVersion: text(v["deviceOpsVersion"]), ledgerContractVersion: count(v["ledgerContractVersion"]), evidenceIngestedAt: text(v["evidenceIngestedAt"]), lastControlAt: text(v["lastControlAt"]), failingControls: count(v["failingControls"]), unknownControls: count(v["unknownControls"]), tlsNotAfter: text(v["tlsNotAfter"]) });
};
