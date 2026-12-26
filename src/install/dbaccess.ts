/**
 * The two typed records a gatherer of many devices works from (spec 032): what a fleet mail announces about a device's database (no secret) and what `root db-access` hands to the one who may log in (the reader password). Each has a builder, a parser that names the field that is wrong, and a JSON Schema, so the estate library parses them instead of reading text.
 *
 * @module
 */
import { err, ok, type Result } from "../core/result.ts";
import { LEDGER_CONTRACT_VERSION, LEDGER_RELATIONS } from "../ledger/contract.ts";
import type { TlsInfo } from "./tls.ts";

export const DEVICE_QUERY_RECORD_VERSION = 1;
export const QUERY_PORT = 5433;
export const QUERY_DATABASE = "device";

/** What the device-query of this release serves beyond the ledger: the schema `device` (catalog, device_facts) and the schema `views` (the views this device contributes, matched by hash). A gatherer turns them on when `available` and the contract version is one it knows. */
export type CatalogFlag = {
  readonly available: boolean;
  readonly schemas: readonly string[];
  readonly contractVersion: number;
};
export const CATALOG_SCHEMAS: readonly string[] = ["device", "views"];

/** `data.deviceQuery` of a fleet mail. Holds no secret: where the database is, which certificate to pin, which contract it speaks and which relations it has. */
export interface DeviceQueryAnnouncement {
  readonly recordVersion: typeof DEVICE_QUERY_RECORD_VERSION;
  readonly host: string;
  readonly address: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly tlsFingerprintSha256: string;
  readonly tlsNotAfter: string;
  readonly tlsPreviousFingerprintSha256: string;
  readonly tlsRotatedAt: string;
  readonly ledgerContractVersion: number;
  /** The relations the reader login may ask for. */
  readonly ledgerRelations: readonly string[];
  /** Relations that exist but only the elevated role may read; a reader must not expect them. */
  readonly ledgerRestrictedRelations: readonly string[];
  readonly catalog: CatalogFlag;
  readonly accessCommand: string;
  readonly clients: string;
  readonly readme: string;
}

// @satisfies 032-FR-004
export const announcementOf = (host: string, address: string, tls: TlsInfo): DeviceQueryAnnouncement => ({
  recordVersion: DEVICE_QUERY_RECORD_VERSION, host, address, port: QUERY_PORT, database: QUERY_DATABASE, user: "device",
  tlsFingerprintSha256: tls.fingerprintSha256, tlsNotAfter: tls.notAfter, tlsPreviousFingerprintSha256: tls.previousFingerprintSha256, tlsRotatedAt: tls.rotatedAt,
  ledgerContractVersion: LEDGER_CONTRACT_VERSION, ledgerRelations: LEDGER_RELATIONS.filter((r) => r.audience === "reader").map((r) => r.name), ledgerRestrictedRelations: LEDGER_RELATIONS.filter((r) => r.audience === "elevated").map((r) => r.name),
  catalog: { available: true, schemas: CATALOG_SCHEMAS, contractVersion: LEDGER_CONTRACT_VERSION },
  accessCommand: "ssh <fleet login>@<host> sudo device-ops root db-access",
  clients: "DBeaver or psql with sslmode=verify-full and that certificate, or an SSH tunnel to 127.0.0.1:5433", readme: "Open it in DBeaver (or psql) from another machine",
});

/** The login `root db-access` prints (one JSON line). Holds the reader password: never mailed, never kept in a repository. */
export interface DbAccess {
  readonly recordVersion: typeof DEVICE_QUERY_RECORD_VERSION;
  readonly role: string;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly port: number;
  readonly ledgerContractVersion: number;
  readonly tls: TlsInfo;
  readonly fromOtherMachines: { readonly host: string; readonly sslmode: string; readonly note: string; readonly fingerprintSha256: string; readonly certificate: string; /** The certificate this one replaced, while a gatherer may still hold its fingerprint; empty otherwise. Public. */ readonly previousCertificate: string };
  readonly fromThisMachineOrThroughATunnel: { readonly host: string; readonly sslmode: string };
}

/** The reader login out of the lines of pgdbp.env; an error names what is missing. */
export const readerLogin = (envText: string): Result<{ readonly user: string; readonly password: string }, string> => {
  const kv = Object.fromEntries(envText.split("\n").flatMap((l) => { const m = /^([A-Z_]+)=(.*)$/.exec(l); return m?.[1] === undefined || m[2] === undefined ? [] : [[m[1], m[2]] as const]; }));
  const user = kv["DEVICE_PGDBP_USER"], password = kv["DEVICE_PGDBP_PASSWORD"];
  return user === undefined || user === "" || password === undefined || password === "" ? err("no reader login in pgdbp.env") : ok({ user, password });
};

// @satisfies 032-FR-005
export const dbAccessOf = (login: { readonly user: string; readonly password: string }, host: string, certificate: string, tls: TlsInfo, previousCertificate = ""): DbAccess => ({
  recordVersion: DEVICE_QUERY_RECORD_VERSION, role: "reader (read-only)", database: QUERY_DATABASE, user: login.user, password: login.password, port: QUERY_PORT, ledgerContractVersion: LEDGER_CONTRACT_VERSION, tls,
  fromOtherMachines: { host, sslmode: "verify-full", note: "TLS is required; give the certificate below as sslrootcert (or accept its fingerprint), or use sslmode=require to encrypt without checking who answers", fingerprintSha256: tls.fingerprintSha256, certificate, previousCertificate },
  fromThisMachineOrThroughATunnel: { host: "127.0.0.1", sslmode: "disable or prefer" },
});

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const tlsOf = (v: unknown): TlsInfo | null => isObj(v) && isStr(v["fingerprintSha256"]) && isStr(v["notAfter"]) && isStr(v["previousFingerprintSha256"]) && isStr(v["rotatedAt"]) ? { fingerprintSha256: v["fingerprintSha256"], notAfter: v["notAfter"], previousFingerprintSha256: v["previousFingerprintSha256"], rotatedAt: v["rotatedAt"] } : null;

/** Parses `data.deviceQuery` of a fleet mail. An older mail without the newer fields is refused with the name of the first one missing, so the caller can fall back to what it knows. */
export const parseAnnouncement = (v: unknown): Result<DeviceQueryAnnouncement, string> => {
  if (!isObj(v)) return err("deviceQuery is not an object");
  for (const k of ["host", "address", "database", "user", "tlsFingerprintSha256", "tlsNotAfter", "tlsPreviousFingerprintSha256", "tlsRotatedAt", "accessCommand", "clients", "readme"]) if (!isStr(v[k])) return err(`deviceQuery.${k} must be a string`);
  for (const k of ["port", "ledgerContractVersion"]) if (!isNum(v[k])) return err(`deviceQuery.${k} must be a number`);
  const rel = v["ledgerRelations"]; if (!Array.isArray(rel) || !rel.every(isStr)) return err("deviceQuery.ledgerRelations must be a list of names");
  const restricted = v["ledgerRestrictedRelations"] ?? [];   // absent in the first mails of this record version
  if (!Array.isArray(restricted) || !restricted.every(isStr)) return err("deviceQuery.ledgerRestrictedRelations must be a list of names");
  const cat = v["catalog"] ?? { available: false, schemas: [], contractVersion: 0 };   // absent in mails of releases before 0.40.2: no catalog
  if (!isObj(cat) || typeof cat["available"] !== "boolean" || !Array.isArray(cat["schemas"]) || !cat["schemas"].every(isStr) || !isNum(cat["contractVersion"])) return err("deviceQuery.catalog must hold available, schemas and contractVersion");
  const catalog: CatalogFlag = { available: cat["available"], schemas: cat["schemas"], contractVersion: cat["contractVersion"] };
  if (v["recordVersion"] !== DEVICE_QUERY_RECORD_VERSION) return err(`deviceQuery.recordVersion ${String(v["recordVersion"])} is not understood`);
  const s = (k: string): string => { const x = v[k]; return isStr(x) ? x : ""; }, n = (k: string): number => { const x = v[k]; return isNum(x) ? x : 0; };
  return ok({ recordVersion: DEVICE_QUERY_RECORD_VERSION, host: s("host"), address: s("address"), port: n("port"), database: s("database"), user: s("user"), tlsFingerprintSha256: s("tlsFingerprintSha256"), tlsNotAfter: s("tlsNotAfter"), tlsPreviousFingerprintSha256: s("tlsPreviousFingerprintSha256"), tlsRotatedAt: s("tlsRotatedAt"), ledgerContractVersion: n("ledgerContractVersion"), ledgerRelations: rel, ledgerRestrictedRelations: restricted, catalog, accessCommand: s("accessCommand"), clients: s("clients"), readme: s("readme") });
};

/** Parses the line `root db-access` printed. */
export const parseDbAccess = (v: unknown): Result<DbAccess, string> => {
  if (!isObj(v)) return err("db-access is not an object");
  if (v["recordVersion"] !== DEVICE_QUERY_RECORD_VERSION) return err(`db-access.recordVersion ${String(v["recordVersion"])} is not understood; upgrade device-ops on the device or the reader`);
  for (const k of ["role", "database", "user", "password"]) if (!isStr(v[k])) return err(`db-access.${k} must be a string`);
  if (!isNum(v["port"]) || !isNum(v["ledgerContractVersion"])) return err("db-access.port and ledgerContractVersion must be numbers");
  const tls = tlsOf(v["tls"]); if (tls === null) return err("db-access.tls is wrong");
  const o = v["fromOtherMachines"], t = v["fromThisMachineOrThroughATunnel"];
  if (!isObj(o) || !["host", "sslmode", "note", "fingerprintSha256", "certificate"].every((k) => isStr(o[k]))) return err("db-access.fromOtherMachines is wrong");
  if (!isObj(t) || !isStr(t["host"]) || !isStr(t["sslmode"])) return err("db-access.fromThisMachineOrThroughATunnel is wrong");
  const s = (x: Obj, k: string): string => { const y = x[k]; return isStr(y) ? y : ""; }, num = (k: string): number => { const y = v[k]; return isNum(y) ? y : 0; };
  return ok({ recordVersion: DEVICE_QUERY_RECORD_VERSION, role: s(v, "role"), database: s(v, "database"), user: s(v, "user"), password: s(v, "password"), port: num("port"), ledgerContractVersion: num("ledgerContractVersion"), tls, fromOtherMachines: { host: s(o, "host"), sslmode: s(o, "sslmode"), note: s(o, "note"), fingerprintSha256: s(o, "fingerprintSha256"), certificate: s(o, "certificate"), previousCertificate: s(o, "previousCertificate") }, fromThisMachineOrThroughATunnel: { host: s(t, "host"), sslmode: s(t, "sslmode") } });
};

type Json = string | number | boolean | null | readonly Json[] | { readonly [k: string]: Json };
type J = { readonly [k: string]: Json };
const str: J = { type: "string" }, num: J = { type: "number" };
const obj = (required: readonly string[], properties: J): J => ({ type: "object", additionalProperties: false, required, properties });
/** JSON Schema (draft 2020-12) of `DeviceQueryAnnouncement`; it is the `deviceQuery` property of `data` in fleet-message.schema.json. */
export const announcementSchema: J = obj(["recordVersion", "host", "address", "port", "database", "user", "tlsFingerprintSha256", "tlsNotAfter", "tlsPreviousFingerprintSha256", "tlsRotatedAt", "ledgerContractVersion", "ledgerRelations", "accessCommand", "clients", "readme"], {
  recordVersion: { const: DEVICE_QUERY_RECORD_VERSION }, host: str, address: str, port: num, database: str, user: str,
  tlsFingerprintSha256: { ...str, description: "SHA-256 of the device's self-signed certificate; pin it." }, tlsNotAfter: { ...str, description: "ISO time the certificate ends." },
  tlsPreviousFingerprintSha256: { ...str, description: "The fingerprint this certificate replaced; empty for the first." }, tlsRotatedAt: str,
  ledgerContractVersion: { ...num, description: "Version of the ledger relations (src/ledger/contract.ts); a reader that knows a lower version must not mount." },
  ledgerRelations: { type: "array", items: str, description: "Relations the reader login may ask for." }, ledgerRestrictedRelations: { type: "array", items: str, description: "Relations only the elevated role may read." },
  catalog: obj(["available", "schemas", "contractVersion"], { available: { type: "boolean", description: "True when device-query serves the schemas listed." }, schemas: { type: "array", items: str, description: "Schemas beyond the ledger: device (catalog, device_facts) and views (contributed views by hash)." }, contractVersion: num }), accessCommand: str, clients: str, readme: str,
});
