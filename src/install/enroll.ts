/**
 * First contact without mail (spec 032 FR-011): `device-ops enroll --json` prints one typed `Enrollment` so a person or an agent can approve a device for the estate before any mail was sent. It is what the first fleet mail says, plus the verbs the device allows and the views it contributes. It holds no secret: the reader password stays behind `root db-access`.
 *
 * @module
 */
import { err, ok, type Result } from "../core/result.ts";
import { LEDGER_CONTRACT_VERSION } from "../ledger/contract.ts";
import { type DeviceView, parseDeviceView } from "../ledger/views.ts";
import { fleetVerbs, rootVerbs } from "../update/sudoers.ts";
import { VERSION } from "../version.ts";
import { type DeviceQueryAnnouncement, announcementOf, parseAnnouncement } from "./dbaccess.ts";
import type { TlsInfo } from "./tls.ts";

export const ENROLLMENT_VERSION = 1;

export interface Enrollment {
  readonly recordVersion: typeof ENROLLMENT_VERSION;
  readonly platform: "linux";
  readonly host: string;
  readonly machineId: string;
  readonly addresses: readonly string[];
  readonly deviceOpsVersion: string;
  readonly ledgerContractVersion: number;
  /** The SSH host key fingerprint (SHA256:...), to compare with what ssh shows on first connect and pin once. */
  readonly sshHostKeyFingerprint: string;
  /** Where the database is and which certificate to pin: the same record a fleet mail carries. */
  readonly deviceQuery: DeviceQueryAnnouncement;
  /** Every `device-ops root <verb>` the device has (a closed list), and the ones the fleet login may run without a password. */
  readonly rootVerbs: readonly string[];
  readonly fleetVerbs: readonly string[];
  /** The views this device contributes, each with the sha256 that a person approves. */
  readonly views: readonly DeviceView[];
}

export interface EnrollFacts { readonly host: string; readonly machineId: string; readonly addresses: readonly string[]; readonly sshHostKeyFingerprint: string; readonly tls: TlsInfo; readonly views: readonly DeviceView[] }

/** Pure: the enrollment record of a device. */
// @satisfies 032-FR-011
export const enrollmentOf = (f: EnrollFacts): Enrollment => ({
  recordVersion: ENROLLMENT_VERSION, platform: "linux", host: f.host, machineId: f.machineId, addresses: f.addresses, deviceOpsVersion: VERSION, ledgerContractVersion: LEDGER_CONTRACT_VERSION,
  sshHostKeyFingerprint: f.sshHostKeyFingerprint, deviceQuery: announcementOf(f.host, f.addresses[0] ?? "", f.tls), rootVerbs: [...rootVerbs], fleetVerbs: [...fleetVerbs], views: f.views,
});

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const strs = (v: unknown): v is readonly string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** Parses what `enroll --json` printed; the error names the field. */
export const parseEnrollment = (v: unknown): Result<Enrollment, string> => {
  if (!isObj(v)) return err("enrollment is not an object");
  if (v["recordVersion"] !== ENROLLMENT_VERSION) return err(`enrollment.recordVersion ${String(v["recordVersion"])} is not understood`);
  if (v["platform"] !== "linux") return err(`enrollment.platform ${String(v["platform"])} is not understood`);
  const { host, machineId, deviceOpsVersion, sshHostKeyFingerprint, ledgerContractVersion: contract, addresses, rootVerbs: rv, fleetVerbs: fv } = { host: v["host"], machineId: v["machineId"], deviceOpsVersion: v["deviceOpsVersion"], sshHostKeyFingerprint: v["sshHostKeyFingerprint"], ledgerContractVersion: v["ledgerContractVersion"], addresses: v["addresses"], rootVerbs: v["rootVerbs"], fleetVerbs: v["fleetVerbs"] };
  if (typeof host !== "string" || typeof machineId !== "string" || typeof deviceOpsVersion !== "string" || typeof sshHostKeyFingerprint !== "string") return err("enrollment.host, machineId, deviceOpsVersion and sshHostKeyFingerprint must be strings");
  if (typeof contract !== "number") return err("enrollment.ledgerContractVersion must be a number");
  if (!strs(addresses) || !strs(rv) || !strs(fv)) return err("enrollment.addresses, rootVerbs and fleetVerbs must be lists of strings");
  const dq = parseAnnouncement(v["deviceQuery"]); if (dq.tag === "err") return err(`enrollment.${dq.error}`);
  const vs = v["views"]; if (!Array.isArray(vs)) return err("enrollment.views must be a list");
  const views: DeviceView[] = []; for (const x of vs) { const p = parseDeviceView(x); if (p.tag === "err") return err(`enrollment.views: ${p.error}`); views.push(p.value); }
  return ok({ recordVersion: ENROLLMENT_VERSION, platform: "linux", host, machineId, addresses, deviceOpsVersion, ledgerContractVersion: contract, sshHostKeyFingerprint, deviceQuery: dq.value, rootVerbs: rv, fleetVerbs: fv, views });
};

/** Plain words for a person who typed `device-ops enroll` without --json. */
export const enrollmentText = (e: Enrollment): string => [
  `${e.host} (${e.addresses.join(", ") || "no address"}), device-ops ${e.deviceOpsVersion}, ledger contract ${e.ledgerContractVersion}`,
  `ssh host key   ${e.sshHostKeyFingerprint === "" ? "(none found)" : e.sshHostKeyFingerprint}`,
  `device-query   ${e.deviceQuery.address}:${e.deviceQuery.port}, certificate ${e.deviceQuery.tlsFingerprintSha256 === "" ? "(none yet: run ensure)" : e.deviceQuery.tlsFingerprintSha256}`,
  `views          ${e.views.length === 0 ? "none" : e.views.map((v) => `${v.name} v${v.version} ${v.sha256.slice(0, 12)}`).join(", ")}`,
  "Approve it in the estate with these facts; `device-ops enroll --json` prints them as one typed record.",
].join("\n");
