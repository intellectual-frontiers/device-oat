/**
 * The certificate device-query answers a TLS request with. Each device makes its own, self-signed, so the machine that gathers many devices needs no certificate authority: it keeps one public certificate per device (or just trusts the fingerprint that the fleet mail and `root db-access` state) and nothing else. The certificate is made once and kept; it is made again only when it is missing or about to expire.
 *
 * @module
 */
import { X509Certificate } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { spawnSync } from "node:child_process";
import { ACCOUNT, GROUP, HOME } from "../update/sudoers.ts";

export const TLS_DIR: string = `${HOME}/.config/device-ops/tls`;
export const TLS_CERT: string = `${TLS_DIR}/server.crt`;
export const TLS_KEY: string = `${TLS_DIR}/server.key`;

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

/** Makes the key and the certificate unless there are good ones; the key is readable by the account only. Returns 0 or the exit code of what failed. */
export const ensureTlsCert = (): number => {
  if (certIsGood(TLS_CERT) && existsSync(TLS_KEY)) return 0;
  const host = hostname();
  mkdirSync(TLS_DIR, { recursive: true, mode: 0o750 });
  const key = `${TLS_KEY}.new`, cert = `${TLS_CERT}.new`;
  const made = spawnSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", key, "-out", cert, "-days", "3650", "-subj", `/CN=${host}/O=device-ops`, "-addext", `subjectAltName=${certNames(host, addresses()).join(",")}`], { stdio: "ignore" });
  if (made.status !== 0) { rmSync(key, { force: true }); rmSync(cert, { force: true }); console.error("device-query TLS: openssl could not make the certificate (is openssl installed?)"); return made.status ?? 1; }
  chmodSync(key, 0o600); chmodSync(cert, 0o644);
  renameSync(key, TLS_KEY); renameSync(cert, TLS_CERT);
  for (const p of [TLS_DIR, TLS_KEY, TLS_CERT]) spawnSync("chown", [`${ACCOUNT}:${GROUP}`, p]);
  console.log(`device-query TLS: made a certificate for ${host} (SHA-256 ${fingerprintOf(readFileSync(TLS_CERT, "utf8"))})`);
  return 0;
};
