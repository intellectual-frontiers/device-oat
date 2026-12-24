/**
 * The evidence a device pushes (spec 032 FR-008): after each comply run one typed mail whose `data.complianceReport` says how many controls pass, fail or are unknown, which ones are not passing and under which ledger contract, so the fleet inbox is a queue of evidence and a gatherer need not mount a device to learn it is failing. The mail's receipt time, stamped by the mail provider, is what a dated report cites. Holds no secret.
 *
 * @module
 */
import { err, ok, type Result } from "../core/result.ts";
import type { Json } from "../mail/fleet-message.ts";
import { LEDGER_CONTRACT_VERSION } from "../ledger/contract.ts";
import type { Summary } from "./run.ts";

export const COMPLIANCE_REPORT_VERSION = 1;
/** The label of the mail; `natureOf` turns it into the type `device.compliance.report`. */
export const COMPLIANCE_REPORT_LABEL = "COMPLIANCE REPORT";

export interface ComplianceReport {
  readonly recordVersion: typeof COMPLIANCE_REPORT_VERSION;
  readonly runId: string;
  readonly pass: number;
  readonly fail: number;
  readonly unknown: number;
  /** Ids of the controls that did not pass in this run (fail or unknown), in baseline order. */
  readonly failingControls: readonly string[];
  readonly ledgerContractVersion: number;
}

/** Pure: the report of a comply run. */
// @satisfies 032-FR-008
export const reportOf = (s: Pick<Summary, "runId" | "pass" | "fail" | "unknown"> & { readonly results: readonly { readonly check: { readonly id: string }; readonly result: string }[] }): ComplianceReport => ({
  recordVersion: COMPLIANCE_REPORT_VERSION, runId: s.runId, pass: s.pass, fail: s.fail, unknown: s.unknown,
  failingControls: s.results.filter((r) => r.result !== "pass").map((r) => r.check.id), ledgerContractVersion: LEDGER_CONTRACT_VERSION,
});

/** The mail body in plain words; the same facts as the record. */
export const reportText = (r: ComplianceReport): string => [
  `Compliance run ${r.runId}: ${r.pass} pass, ${r.fail} fail, ${r.unknown} unknown.`,
  r.failingControls.length === 0 ? "Every control passes." : `Not passing: ${r.failingControls.join(", ")}.`,
  "", "The machine-readable record is data.complianceReport of fleet-message.json.",
].join("\n");

/** The subject label: a failing run says so, so an inbox shows it (the tone of a mail comes from its subject). */
export const reportLabel = (r: ComplianceReport): string => `${COMPLIANCE_REPORT_LABEL} ${r.runId}${r.fail > 0 ? " | WARN" : ""}`;

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

export const parseComplianceReport = (v: unknown): Result<ComplianceReport, string> => {
  if (!isObj(v)) return err("complianceReport is not an object");
  if (v["recordVersion"] !== COMPLIANCE_REPORT_VERSION) return err(`complianceReport.recordVersion ${String(v["recordVersion"])} is not understood`);
  const runId = v["runId"], failing = v["failingControls"], contract = v["ledgerContractVersion"];
  if (typeof runId !== "string" || runId === "") return err("complianceReport.runId must be a string");
  for (const k of ["pass", "fail", "unknown"]) if (!count(v[k])) return err(`complianceReport.${k} must be a whole number`);
  if (!Array.isArray(failing) || !failing.every((x): x is string => typeof x === "string")) return err("complianceReport.failingControls must be a list of control ids");
  if (!count(contract)) return err("complianceReport.ledgerContractVersion must be a whole number");
  return ok({ recordVersion: COMPLIANCE_REPORT_VERSION, runId, pass: Number(v["pass"]), fail: Number(v["fail"]), unknown: Number(v["unknown"]), failingControls: failing, ledgerContractVersion: contract });
};

/** JSON Schema of `ComplianceReport`; the `complianceReport` property of `data` in fleet-message.schema.json. */
export const complianceReportSchema: { readonly [k: string]: Json } = {
  type: "object", additionalProperties: false, required: ["recordVersion", "runId", "pass", "fail", "unknown", "failingControls", "ledgerContractVersion"],
  properties: { recordVersion: { const: COMPLIANCE_REPORT_VERSION }, runId: { type: "string" }, pass: { type: "integer", minimum: 0 }, fail: { type: "integer", minimum: 0 }, unknown: { type: "integer", minimum: 0 }, failingControls: { type: "array", items: { type: "string" } }, ledgerContractVersion: { type: "integer", minimum: 0 } },
};
