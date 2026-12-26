import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseline } from "../src/compliance/controls.ts";
import { ingestEvidence } from "../src/compliance/ingest.ts";
import { queryCriteria } from "../src/compliance/soc2.ts";
import { dbAccessOf, parseAnnouncement, parseDbAccess, readerLogin, announcementOf, announcementSchema } from "../src/install/dbaccess.ts";
import { certNames, noTlsInfo, tlsInfoOf, type TlsInfo } from "../src/install/tls.ts";
import { LEDGER_CONTRACT_VERSION, LEDGER_RELATIONS, atcFragment } from "../src/ledger/contract.ts";
import { openLedger, querySql } from "../src/ledger/ledger.ts";
import { expectedRows, metaRows } from "../src/ledger/meta.ts";
import { fleetMessageSchema, parseFleetMessage, toFleetMessage } from "../src/mail/fleet-message.ts";
import { newReaderPassword, withReaderPassword } from "../src/install/rotate.ts";
import { deviceStatus, parseDeviceStatus } from "../src/install/status.ts";
import { compactEvidence } from "../src/ledger/retention.ts";
import { recordEmail } from "../src/mail/outbox.ts";
import type { Ctx } from "../src/mail/compose.ts";

const dir = (): string => mkdtempSync(join(tmpdir(), "estate-"));
const makeCert = (): string => { const d = dir(); spawnSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", join(d, "k"), "-out", join(d, "c"), "-days", "90", "-subj", "/CN=t", "-addext", `subjectAltName=${certNames("t", ["10.0.0.5"]).join(",")}`], { stdio: "ignore" }); return readFileSync(join(d, "c"), "utf8"); };
const rec = (attributes: object, nano = "1766534400000000000"): string => JSON.stringify({ timeUnixNano: nano, severityText: "INFO", body: "x", resource: {}, attributes });
const facts = (tls: TlsInfo = noTlsInfo) => ({ machineId: "m-1", deviceOpsVersion: "9.9.9", tls });

test("the ledger's tables, views and columns are exactly the catalog a reader is given", () => {
  const p = join(dir(), "ledger.db"); openLedger(p).close();
  const found = querySql(p, "select name || ':' || type as id from sqlite_master where (name glob 'device_*' or name glob 'op_*') and type in ('table','view') order by name").map((r) => r["id"]);
  expect(found).toEqual(LEDGER_RELATIONS.map((r) => `${r.name}:${r.kind}`).sort());
  for (const rel of LEDGER_RELATIONS) {
    const cols = querySql(p, `select name from pragma_table_info('${rel.name}') where name <> 'id' order by cid`).map((c) => c["name"]);
    expect(cols).toEqual(rel.columns.map((c) => c.name));
  }
});

test("the osquery ATC fragment is the catalog, nothing else", () => {
  expect(JSON.parse(readFileSync(new URL("../src/install/osquery-atc.json", import.meta.url), "utf8"))).toEqual(atcFragment());
});

test("views give the newest result, what fails now, and what evidence is missing", () => {
  const d = dir(), checks = join(d, "c.jsonl"), snaps = join(d, "s.jsonl"), db = join(d, "ledger.db");
  const ctl = (run: string, id: string, result: string): object => ({ event: "compliance.check", "control.id": id, title: id, "control.nist80053": ["AC-17"], "control.iso27001": [], result, evidence: "e", remediation: "r", "run.id": run });
  writeFileSync(checks, [rec(ctl("r1", "firewall-active", "fail"), "1766534400000000000"), rec(ctl("r1", "aslr-on", "pass"), "1766534400000000000"), rec(ctl("r2", "firewall-active", "pass"), "1766620800000000000"), rec(ctl("r2", "aslr-on", "unknown"), "1766620800000000000")].join("\n") + "\n");
  writeFileSync(snaps, [rec({ event: "osquery.snapshot", query: "accounts", "run.id": "r1", rows: 4, data: "[]" }), rec({ event: "osquery.snapshot", query: "accounts", "run.id": "r2", rows: 5, data: "[]" }, "1766620800000000000"), rec({ event: "osquery.snapshot", query: "password_aging", "run.id": "r2", rows: 2, data: "[]" }, "1766620800000000000")].join("\n") + "\n");
  ingestEvidence(db, checks, snaps, facts());
  expect(querySql(db, "select control_id, run_id, result from device_controls_latest order by control_id")).toEqual([{ control_id: "aslr-on", run_id: "r2", result: "unknown" }, { control_id: "firewall-active", run_id: "r2", result: "pass" }]);
  expect(querySql(db, "select control_id from device_failing")).toEqual([{ control_id: "aslr-on" }]);
  expect(querySql(db, "select rows, last_at is not null as seen from device_coverage where kind='snapshot' and name='accounts'")).toEqual([{ rows: 5, seen: 1 }]);
  expect(querySql(db, "select count(*) as n from device_coverage where kind='snapshot' and name='password_aging' and last_at is not null")).toEqual([{ n: 1 }]);
  const missing = querySql(db, "select kind, name from device_coverage where last_at is null");
  expect(missing.length).toBe(baseline.length - 2 + Object.keys(queryCriteria).length - 2);
  expect(missing.some((m) => m["kind"] === "control" && m["name"] === "disk-encryption")).toBe(true);
});

test("meta is written with the evidence, replaced rather than doubled, and says which certificate to pin", () => {
  const d = dir(), db = join(d, "ledger.db"), none = join(d, "none.jsonl");
  const tls = tlsInfoOf(makeCert(), null);
  ingestEvidence(db, none, none, facts(tls)); ingestEvidence(db, none, none, facts(tls));
  const m = Object.fromEntries(querySql(db, "select key, value from device_meta").map((r) => [String(r["key"]), String(r["value"])]));
  expect(m["ledger_contract_version"]).toBe(String(LEDGER_CONTRACT_VERSION)); expect(m["machine_id"]).toBe("m-1"); expect(m["tls_fingerprint_sha256"]).toBe(tls.fingerprintSha256);
  expect(Object.keys(m).length).toBe(metaRows(facts(), "t").length + 3);   // plus the three keys of the last compaction
  expect(querySql(db, "select count(*) as n from device_expected")).toEqual([{ n: expectedRows().length }]);
});

test("a certificate rotation is told with the fingerprint it replaced, and only for the certificate it names", () => {
  const pem = makeCert(), fp = tlsInfoOf(pem, null).fingerprintSha256;
  expect(tlsInfoOf(pem, { currentFingerprintSha256: fp, previousFingerprintSha256: "AA:BB", rotatedAt: "2026-12-24T00:00:00.000Z" })).toMatchObject({ fingerprintSha256: fp, previousFingerprintSha256: "AA:BB", rotatedAt: "2026-12-24T00:00:00.000Z" });
  expect(tlsInfoOf(pem, { currentFingerprintSha256: "ZZ", previousFingerprintSha256: "AA:BB", rotatedAt: "x" })).toMatchObject({ previousFingerprintSha256: "", rotatedAt: "" });
  expect(tlsInfoOf(pem, null).notAfter).toMatch(/^\d{4}-\d\d-\d\dT/);
});

test("a fleet mail announces the database with a typed record a reader can parse", () => {
  const tls = tlsInfoOf(makeCert(), null);
  const ctx: Ctx = { machineId: "m-1", host: "box-01", model: "X", serial: "", mac: "", fingerprint: "SHA256:abc", dbTls: tls, dbTlsFingerprint: tls.fingerprintSha256, bios: "", at: "t" };
  const m = toFleetMessage({ messageId: "id-1", subject: "INTERROGATION 1 | box-01", body: "b", queuedAt: "t", ctx, addresses: ["10.0.0.5"] }, "t");
  const parsed = parseFleetMessage(JSON.parse(JSON.stringify(m)));
  expect(parsed.tag).toBe("ok");
  const a = parseAnnouncement(m.data["deviceQuery"]);
  expect(a).toEqual({ tag: "ok", value: announcementOf("box-01", "10.0.0.5", tls) });
  if (a.tag === "ok") { expect(a.value.ledgerRelations).toContain("device_controls_latest"); expect(a.value.ledgerRelations).not.toContain("device_snapshots_restricted"); expect(a.value.ledgerRestrictedRelations).toEqual(["device_snapshots_restricted"]); expect(a.value.ledgerContractVersion).toBe(LEDGER_CONTRACT_VERSION); }
  expect(JSON.stringify(m)).not.toContain("password\":");
  expect(JSON.stringify(fleetMessageSchema)).toContain(JSON.stringify(announcementSchema));
});

test("an older announcement, or a wrong one, is refused with the field's name", () => {
  const tls = tlsInfoOf(makeCert(), null), good: Record<string, unknown> = JSON.parse(JSON.stringify(announcementOf("h", "1.2.3.4", tls)));
  const { ledgerContractVersion: _gone, ...old } = good;
  expect(parseAnnouncement(old)).toEqual({ tag: "err", error: "deviceQuery.ledgerContractVersion must be a number" });
  expect(parseAnnouncement({ ...good, recordVersion: 2 })).toEqual({ tag: "err", error: "deviceQuery.recordVersion 2 is not understood" });
  expect(parseAnnouncement(null).tag).toBe("err");
});

test("db-access is one typed record that round-trips and is refused when the login is missing", () => {
  const tls = tlsInfoOf(makeCert(), null);
  const login = readerLogin("DEVICE_PGDBP_USER=reader\nDEVICE_PGDBP_PASSWORD=pw\nOTHER=1\n");
  expect(login).toEqual({ tag: "ok", value: { user: "reader", password: "pw" } });
  expect(readerLogin("DEVICE_PGDBP_USER=reader\n")).toEqual({ tag: "err", error: "no reader login in pgdbp.env" });
  if (login.tag !== "ok") throw new Error("login");
  const a = dbAccessOf(login.value, "box-01", "PEM", tls);
  expect(parseDbAccess(JSON.parse(JSON.stringify(a)))).toEqual({ tag: "ok", value: a });
  expect(a.fromOtherMachines.fingerprintSha256).toBe(tls.fingerprintSha256);
  expect(parseDbAccess({ ...a, recordVersion: 9 }).tag).toBe("err");
});

test("a sent or refused mail is written to device_emails, so the ledger and the acceptance test can tell what was mailed", () => {
  if (process.getuid?.() === 0) return;   // the writer refuses to run as root
  const d = dir(); openLedger(join(d, "ledger.db")).close();
  expect(recordEmail(d, "READY | box", "sent")).toBe(true); expect(recordEmail(d, "BAD | box", "rejected")).toBe(true);
  expect(querySql(join(d, "ledger.db"), "select subject, status from device_emails order by id")).toEqual([{ subject: "READY | box", status: "sent" }, { subject: "BAD | box", status: "rejected" }]);
});

test("the reader password is replaced and nothing else in pgdbp.env changes", () => {
  const env = "DEVICE_PGDBP_PASSWORD=old\nDEVICE_PGDBP_USER=device\nDEVICE_PGDBP_ELEVATED_PASSWORD=keep\nDEVICE_PGDBP_HOST=0.0.0.0\n";
  const pw = newReaderPassword();
  expect(pw).toMatch(/^[0-9a-f]{48}$/);
  expect(withReaderPassword(env, pw)).toEqual({ tag: "ok", value: `DEVICE_PGDBP_PASSWORD=${pw}\nDEVICE_PGDBP_USER=device\nDEVICE_PGDBP_ELEVATED_PASSWORD=keep\nDEVICE_PGDBP_HOST=0.0.0.0\n` });
  expect(withReaderPassword("DEVICE_PGDBP_USER=device\n", pw).tag).toBe("err");
  expect(withReaderPassword(env, "short").tag).toBe("err");
});

test("old evidence is thinned to one row a day and never to nothing, newer evidence stays whole, and a second pass removes nothing", () => {
  const p = join(dir(), "ledger.db"), l = openLedger(p), now = new Date("2026-12-24T00:00:00Z");
  const ins = l.db.query("INSERT INTO device_snapshots (run_id, at, query_name, soc2, row_count, rows_json) VALUES (?, ?, ?, '', 1, '[]')");
  ins.run("a", "2025-01-01T01:00:00Z", "accounts"); ins.run("b", "2025-01-01T09:00:00Z", "accounts"); ins.run("c", "2025-01-02T09:00:00Z", "accounts");
  ins.run("d", "2026-12-01T01:00:00Z", "accounts"); ins.run("e", "2026-12-01T09:00:00Z", "accounts");
  expect(compactEvidence(l.db, now)).toBe(1);
  expect(compactEvidence(l.db, now)).toBe(0);
  l.close();
  expect(querySql(p, "select run_id from device_snapshots order by at").map((r) => r["run_id"])).toEqual(["a", "c", "d", "e"]);
  expect(querySql(p, "select value from device_meta where key = 'evidence_full_days'")).toEqual([{ value: "400" }]);
});

test("the estate block of status counts what fails now and parses back", () => {
  const d = dir(), db = join(d, "ledger.db"), checks = join(d, "c.jsonl"), none = join(d, "none.jsonl");
  const ctl = (id: string, result: string): string => rec({ event: "compliance.check", "control.id": id, title: id, "control.nist80053": ["AC-17"], "control.iso27001": [], result, evidence: "e", remediation: "r", "run.id": "r1" });
  writeFileSync(checks, [ctl("a", "pass"), ctl("b", "fail"), ctl("c", "unknown")].join("\n") + "\n");
  ingestEvidence(db, checks, none, facts());
  const st = deviceStatus(db);
  expect(st).toMatchObject({ recordVersion: 2, ledgerContractVersion: LEDGER_CONTRACT_VERSION, failingControls: 1, unknownControls: 1 });
  expect(st.evidenceIngestedAt).not.toBe("");
  expect(parseDeviceStatus(JSON.parse(JSON.stringify(st)))).toEqual({ tag: "ok", value: st });
  expect(deviceStatus(join(d, "missing.db")).failingControls).toBe(0);
  expect(parseDeviceStatus({ ...st, recordVersion: 7 }).tag).toBe("err");
});

test("device_coverage never serves an empty rows value, so a reader can type the column as an integer", () => {
  const d = dir(), checks = join(d, "c.jsonl"), snaps = join(d, "s.jsonl"), db = join(d, "ledger.db");
  writeFileSync(checks, ""); writeFileSync(snaps, "");
  ingestEvidence(db, checks, snaps, facts());
  const rows = querySql(db, "select rows from device_coverage");
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((r) => r["rows"] === 0)).toBe(true);
});
