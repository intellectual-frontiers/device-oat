/**
 * The certificate device-query answers a TLS request with. Each device makes its own, self-signed, so the machine that gathers many devices needs no certificate authority: it keeps one public certificate per device (or just trusts the fingerprint that the fleet mail and `root db-access` state) and nothing else. The certificate is made once and kept; it is made again only when it is missing or about to expire.
 *
 * @module
 */
import { X509Certificate } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { spawnSync } from "node:child_process";
import { ACCOUNT, GROUP, HOME } from "../update/sudoers.ts";

export const TLS_DIR: string = `${HOME}/.config/device-ops/tls`;
export const TLS_CERT: string = `${TLS_DIR}/server.crt`;
export const TLS_KEY: string = `${TLS_DIR}/server.key`;
/** Public facts about the certificate that came before the current one (fingerprints only, never a key). */
/** Public copies of the certificate and its rotation record, readable by every login (the folder of the account is not): a login that has no right to the account, such as the fleet login, still learns what to pin. They hold nothing secret. */
export const TLS_PUBLIC_CERT = "/etc/device-ops/query-tls.crt";
export const TLS_PUBLIC_HISTORY = "/etc/device-ops/query-tls-rotation.json";
export const TLS_HISTORY: string = `${TLS_DIR}/rotation.json`;
/** The public certificate that the current one replaced, kept so a gatherer that has not pinned the new fingerprint yet still has what it pinned (spec 032 FR-007). Public, never a key. */
export const TLS_PREVIOUS_CERT: string = `${TLS_DIR}/previous.crt`;

/** What a gatherer must know to keep trusting a device: the fingerprint it pinned, when that certificate ends, and, after a rotation, which fingerprint it replaced and when. Empty strings where unknown. */
export interface TlsInfo {
  readonly fingerprintSha256: string;
  /** ISO time the certificate stops being valid. */
  readonly notAfter: string;
  readonly previousFingerprintSha256: string;
  /** ISO time the current certificate was made in place of the previous one; empty if it is the first. */
  readonly rotatedAt: string;
}
export const noTlsInfo: TlsInfo = { fingerprintSha256: "", notAfter: "", previousFingerprintSha256: "", rotatedAt: "" };

const isObj = (v: unknown): v is { readonly [k: string]: unknown } => typeof v === "object" && v !== null && !Array.isArray(v);

/** Pure: the certificate's own facts joined with what the rotation file recorded (a rotation record counts only when the certificate it names as current is this one). */
// @satisfies 032-FR-003
export const tlsInfoOf = (pem: string, history: unknown): TlsInfo => {
  const c = new X509Certificate(pem), fp = c.fingerprint256;
  const h = isObj(history) && history["currentFingerprintSha256"] === fp ? history : null;
  return { fingerprintSha256: fp, notAfter: new Date(c.validTo).toISOString(), previousFingerprintSha256: typeof h?.["previousFingerprintSha256"] === "string" ? h["previousFingerprintSha256"] : "", rotatedAt: typeof h?.["rotatedAt"] === "string" ? h["rotatedAt"] : "" };
};

/** Reads the certificate and the rotation file; the empty info where there is no certificate. */
export const readTlsInfo = (cert: string = TLS_CERT, history: string = TLS_HISTORY): TlsInfo => {
  let pem = ""; try { pem = readFileSync(cert, "utf8"); } catch { try { pem = readFileSync(TLS_PUBLIC_CERT, "utf8"); } catch { return noTlsInfo; } }
  let h: unknown = null; try { h = JSON.parse(readFileSync(history, "utf8")); } catch { try { h = JSON.parse(readFileSync(TLS_PUBLIC_HISTORY, "utf8")); } catch { /* no rotation yet */ } }
  try { return tlsInfoOf(pem, h); } catch { return noTlsInfo; }
};

/** The names and addresses the certificate answers for: the machine's name, `localhost`, and every IPv4 address it has. No IPv6 address is listed: libpq 17 refuses a certificate with an IPv16 entry under verify-full ("IP address with invalid length 16"), and the name or an IPv4 address reaches the device. */
export const certNames = (host: string, addresses: readonly string[]): readonly string[] => [...new Set([`DNS:${host}`, "DNS:localhost", "IP:127.0.0.1", ...addresses.filter((a) => !a.includes(":")).map((a) => `IP:${a}`)])];

const addresses = (): readonly string[] => Object.values(networkInterfaces()).flatMap((l) => (l ?? []).filter((i) => !i.internal && !i.address.startsWith("fe80:")).map((i) => i.address));

/** The SHA-256 fingerprint of a certificate as clients show it: pairs of capital hex digits with colons. */
export const fingerprintOf = (pem: string): string => new X509Certificate(pem).fingerprint256;

/** Whether the certificate file exists, can be read, is good for 30 more days and lists no IPv6 address (an older certificate that does is made again). */
export const certIsGood = (path: string, now: number = Date.now()): boolean => {
  if (!existsSync(path)) return false;
  try { const c = new X509Certificate(readFileSync(path, "utf8")); return new Date(c.validTo).getTime() - now > 30 * 86_400_000 && !/IP Address:[0-9A-Fa-f]*:/.test(c.subjectAltName ?? ""); } catch { return false; }
};

/** Days until the certificate at `path` ends (negative when it has ended); null where it cannot be read. */
export const tlsDaysLeft = (path: string = TLS_CERT, now: number = Date.now()): number | null => {
  try { return Math.floor((new Date(new X509Certificate(readFileSync(path, "utf8")).validTo).getTime() - now) / 86_400_000); } catch { return null; }
};

/** The previous certificate, only while it is the one the rotation record names; empty otherwise. */
export const readPreviousCert = (): string => {
  try { const pem = readFileSync(TLS_PREVIOUS_CERT, "utf8"); return fingerprintOf(pem) === readTlsInfo().previousFingerprintSha256 ? pem : ""; } catch { return ""; }
};

/** Makes the key and the certificate unless there are good ones (or `force`, for `root rotate-cert`); the key is readable by the account only. The certificate it replaces is kept as previous.crt and named in the rotation record, so the new fingerprint can be pinned by a gatherer that holds the old one. Returns 0 or the exit code of what failed. */
// @satisfies 032-FR-007
export const makeTlsCert = (force: boolean): number => {
  if (!force && certIsGood(TLS_CERT) && existsSync(TLS_KEY)) return 0;
  const host = hostname();
  mkdirSync(TLS_DIR, { recursive: true, mode: 0o750 });
  const key = `${TLS_KEY}.new`, cert = `${TLS_CERT}.new`;
  const made = spawnSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", key, "-out", cert, "-days", "3650", "-subj", `/CN=${host}/O=device-ops`, "-addext", `subjectAltName=${certNames(host, addresses()).join(",")}`], { stdio: "ignore" });
  if (made.status !== 0) { rmSync(key, { force: true }); rmSync(cert, { force: true }); console.error("device-query TLS: openssl could not make the certificate (is openssl installed?)"); return made.status ?? 1; }
  chmodSync(key, 0o600); chmodSync(cert, 0o644);
  const hadOne = existsSync(TLS_CERT), before = hadOne ? readTlsInfo().fingerprintSha256 : "";
  if (hadOne) { try { copyFileSync(TLS_CERT, TLS_PREVIOUS_CERT); chmodSync(TLS_PREVIOUS_CERT, 0o644); } catch { /* the fingerprint is still recorded */ } }
  renameSync(key, TLS_KEY); renameSync(cert, TLS_CERT);
  const now = fingerprintOf(readFileSync(TLS_CERT, "utf8"));
  try { writeFileSync(TLS_HISTORY, `${JSON.stringify({ currentFingerprintSha256: now, previousFingerprintSha256: before, rotatedAt: before === "" ? "" : new Date().toISOString() })}\n`, { mode: 0o644 }); } catch { /* the certificate still works without its history */ }
  for (const p of [TLS_DIR, TLS_KEY, TLS_CERT, TLS_HISTORY, TLS_PREVIOUS_CERT]) spawnSync("chown", [`${ACCOUNT}:${GROUP}`, p]);
  console.log(`device-query TLS: made a certificate for ${host} (SHA-256 ${now})`);
  return 0;
};
/** Leaves the public copies where every login can read them; silent where this is not root. */
export const publishTlsInfo = (): void => {
  try { mkdirSync("/etc/device-ops", { recursive: true }); copyFileSync(TLS_CERT, TLS_PUBLIC_CERT); chmodSync(TLS_PUBLIC_CERT, 0o644); if (existsSync(TLS_HISTORY)) { copyFileSync(TLS_HISTORY, TLS_PUBLIC_HISTORY); chmodSync(TLS_PUBLIC_HISTORY, 0o644); } } catch { /* not root, or no certificate yet */ }
};
export const ensureTlsCert = (): number => { const code = makeTlsCert(false); if (code === 0) publishTlsInfo(); return code; };
