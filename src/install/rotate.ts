/**
 * Rotating the reader login of device-query (spec 032 FR-006): a new random password goes into pgdbp.env in place of the old one, nothing else in the file changes. The verb that uses it restarts the service and prints the new typed login; the password is never mailed.
 *
 * @module
 */
import { randomBytes } from "node:crypto";
import { err, ok, type Result } from "../core/result.ts";
import type { Json } from "../mail/fleet-message.ts";
import { LEDGER_CONTRACT_VERSION } from "../ledger/contract.ts";
import type { TlsInfo } from "./tls.ts";

export const newReaderPassword = (): string => randomBytes(24).toString("hex");

/** Pure: the text of pgdbp.env with the reader password replaced. Refuses a file that has no reader password line, so a rotation can never create a half-made login. */
// @satisfies 032-FR-006
export const withReaderPassword = (envText: string, password: string): Result<string, string> => {
  if (!/^DEVICE_PGDBP_PASSWORD=.+$/m.test(envText)) return err("pgdbp.env has no reader password line; run `ensure` first");
  if (!/^[0-9a-f]{32,}$/.test(password)) return err("the new password must be at least 32 hex digits");
  return ok(envText.replace(/^DEVICE_PGDBP_PASSWORD=.*$/m, `DEVICE_PGDBP_PASSWORD=${password}`));
};

export const CERTIFICATE_ROTATED_VERSION = 1;
/** The subject label of the mail `device.certificate.rotated`. */
export const CERTIFICATE_ROTATED_LABEL = "CERTIFICATE ROTATED";
/** `data.certificateRotated` of that mail (spec 032 FR-007): the new certificate and the one it replaced, so a gatherer that holds the old fingerprint pins the new one without a person; any other change is a candidate for a person. No key, no secret. */
export interface CertificateRotated {
  readonly recordVersion: typeof CERTIFICATE_ROTATED_VERSION;
  readonly host: string;
  readonly machineId: string;
  readonly tls: TlsInfo;
  readonly ledgerContractVersion: number;
}
// @satisfies 032-FR-007
export const certificateRotatedOf = (host: string, machineId: string, tls: TlsInfo): CertificateRotated => ({ recordVersion: CERTIFICATE_ROTATED_VERSION, host, machineId, tls, ledgerContractVersion: LEDGER_CONTRACT_VERSION });

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
export const parseCertificateRotated = (v: unknown): Result<CertificateRotated, string> => {
  if (!isObj(v)) return err("certificateRotated is not an object");
  if (v["recordVersion"] !== CERTIFICATE_ROTATED_VERSION) return err(`certificateRotated.recordVersion ${String(v["recordVersion"])} is not understood`);
  const t = v["tls"], host = v["host"], machineId = v["machineId"], contract = v["ledgerContractVersion"];
  if (typeof host !== "string" || typeof machineId !== "string" || typeof contract !== "number") return err("certificateRotated.host, machineId and ledgerContractVersion are wrong");
  if (!isObj(t) || !["fingerprintSha256", "notAfter", "previousFingerprintSha256", "rotatedAt"].every((k) => typeof t[k] === "string")) return err("certificateRotated.tls is wrong");
  const s = (k: string): string => { const x = t[k]; return typeof x === "string" ? x : ""; };
  return ok({ recordVersion: CERTIFICATE_ROTATED_VERSION, host, machineId, tls: { fingerprintSha256: s("fingerprintSha256"), notAfter: s("notAfter"), previousFingerprintSha256: s("previousFingerprintSha256"), rotatedAt: s("rotatedAt") }, ledgerContractVersion: contract });
};
export const certificateRotatedSchema: { readonly [k: string]: Json } = {
  type: "object", additionalProperties: false, required: ["recordVersion", "host", "machineId", "tls", "ledgerContractVersion"],
  properties: { recordVersion: { const: CERTIFICATE_ROTATED_VERSION }, host: { type: "string" }, machineId: { type: "string" }, ledgerContractVersion: { type: "integer" }, tls: { type: "object", additionalProperties: false, required: ["fingerprintSha256", "notAfter", "previousFingerprintSha256", "rotatedAt"], properties: { fingerprintSha256: { type: "string" }, notAfter: { type: "string" }, previousFingerprintSha256: { type: "string" }, rotatedAt: { type: "string" } } } },
};
