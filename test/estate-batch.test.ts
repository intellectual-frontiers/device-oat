// The device side of the thin estate (spec 032 FR-007, 008, 011, 012, 013, 015, 016): what a gatherer reads without guessing.
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseline, evaluateCheck, type Check } from "../src/compliance/controls.ts";
import { COMPLIANCE_REPORT_LABEL, parseComplianceReport, reportLabel, reportOf, reportText } from "../src/compliance/report.ts";
import { ingestEvidence } from "../src/compliance/ingest.ts";
import { parseAnnouncement } from "../src/install/dbaccess.ts";
import { enrollmentOf, enrollmentText, parseEnrollment } from "../src/install/enroll.ts";
import { CERTIFICATE_ROTATED_LABEL, certificateRotatedOf, parseCertificateRotated } from "../src/install/rotate.ts";
import { deviceStatus, noLiveFacts, parseDeviceStatus } from "../src/install/status.ts";
import { noTlsInfo } from "../src/install/tls.ts";
import { LEDGER_CONTRACT_VERSION, LEDGER_RELATIONS, contractFile } from "../src/ledger/contract.ts";
import { openLedger, querySql } from "../src/ledger/ledger.ts";
import { guardViewSql, loadViews, parseDeviceView, viewHash } from "../src/ledger/views.ts";
import { fleetMessageSchema, natureOf, parseFleetMessage, toFleetMessage } from "../src/mail/fleet-message.ts";
import type { Ctx } from "../src/mail/compose.ts";

const dir = (): string => mkdtempSync(join(tmpdir(), "batch-"));
const view = { name: "svc_postgres_replication_lag", version: 1, purpose: "Seconds a replica is behind", columns: [{ name: "seconds", type: "integer" }], sql: "select 3 as seconds limit 1" };
const ctx: Ctx = { machineId: "m-1", host: "box", model: "m", serial: "s", mac: "00", fingerprint: "SHA256:abc", bios: "b", at: "2026-12-24T00:00:00Z" };
const must = <T>(r: { readonly tag: "ok"; readonly value: T } | { readonly tag: "err"; readonly error: string }): T => { if (r.tag === "err") throw new Error(r.error); return r.value; };
const find = (id: string): Check => { const c = baseline.find((x) => x.id === id); if (c === undefined) throw new Error(`no control ${id}`); return c; };

test("ledger-contract.json is the catalog, version and all, and is what the repository ships", () => {
  const shipped: unknown = JSON.parse(readFileSync(new URL("../schema/ledger-contract.json", import.meta.url), "utf8"));
  expect(shipped).toEqual(JSON.parse(JSON.stringify(contractFile())));
  expect(contractFile().version).toBe(LEDGER_CONTRACT_VERSION);
  expect(contractFile().relations.map((r) => r.name)).toEqual(LEDGER_RELATIONS.map((r) => r.name));
});

test("a ledger a newer device-ops added to is opened by this one, and its data is intact", () => {
  const p = join(dir(), "ledger.db"); const l = openLedger(p); l.addEmail("first", "sent"); l.close();
  const raw = openLedger(p); raw.db.exec("CREATE TABLE device_future (a TEXT); ALTER TABLE device_emails ADD COLUMN extra TEXT DEFAULT ''; CREATE VIEW device_future_view AS SELECT 1 AS one;"); raw.close();   // what a later version would have added
  const again = openLedger(p); again.addEmail("second", "sent"); again.close();
  expect(querySql(p, "select subject from device_emails order by id").map((r) => r["subject"])).toEqual(["first", "second"]);
  expect(querySql(p, "select user_version from pragma_user_version")).toEqual([{ user_version: 1 }]);
});

test("a view is one bounded read-only SELECT with a name that is not the contract's, and its hash names its definition", () => {
  const v = must(parseDeviceView(view));
  expect(v.sha256).toBe(viewHash(v));
  expect(must(parseDeviceView({ ...view, version: 2 })).sha256).not.toBe(v.sha256);
  expect(parseDeviceView({ ...view, sha256: "00" }).tag).toBe("err");
  expect(parseDeviceView({ ...v }).tag).toBe("ok");
  expect(guardViewSql("select 1")).toContain("LIMIT");
  expect(guardViewSql("select 1 limit 99999")).toContain("LIMIT");
  expect(guardViewSql("delete from device_runs limit 1")).not.toBeNull();
  expect(guardViewSql("select * from curl limit 1")).toContain("curl");
  expect(guardViewSql("select 1; select 2 limit 1")).not.toBeNull();
  expect(parseDeviceView({ ...view, name: "device_runs" }).tag).toBe("err");
  expect(parseDeviceView({ ...view, columns: [] }).tag).toBe("err");
  expect(parseDeviceView({ ...view, columns: [{ name: "Seconds", type: "text" }] }).tag).toBe("err");
});

test("a directory of views loads the good ones and names the bad ones", () => {
  const d = dir();
  writeFileSync(join(d, "a.json"), JSON.stringify(view)); writeFileSync(join(d, "b.json"), JSON.stringify({ ...view, name: "svc_other", sql: "select 1" })); writeFileSync(join(d, "c.json"), "{"); writeFileSync(join(d, "d.json"), JSON.stringify(view)); writeFileSync(join(d, "e.txt"), "x");
  const r = loadViews(d);
  expect(r.views.map((v) => v.name)).toEqual(["svc_postgres_replication_lag"]);
  expect(r.refused.map((x) => x.file).sort()).toEqual(["b.json", "c.json", "d.json"]);
  expect(loadViews(join(d, "none")).views).toEqual([]);
});

test("the ledger holds the views a device contributes, replaced with each ingest", () => {
  const d = dir(), db = join(d, "ledger.db"), none = join(d, "none.jsonl"), v = must(parseDeviceView(view));
  ingestEvidence(db, none, none, { machineId: "m", deviceOpsVersion: "1", tls: noTlsInfo, views: [v] });
  expect(querySql(db, "select name, version, sha256 from device_views")).toEqual([{ name: v.name, version: 1, sha256: v.sha256 }]);
  ingestEvidence(db, none, none, { machineId: "m", deviceOpsVersion: "1", tls: noTlsInfo });
  expect(querySql(db, "select count(*) as n from device_views")).toEqual([{ n: 0 }]);
});

test("enrollment is typed, round-trips and carries no secret", () => {
  const v = must(parseDeviceView(view));
  const e = enrollmentOf({ host: "box", machineId: "m-1", addresses: ["10.0.0.5"], sshHostKeyFingerprint: "SHA256:abc", tls: { ...noTlsInfo, fingerprintSha256: "AA:BB" }, views: [v] });
  expect(parseEnrollment(JSON.parse(JSON.stringify(e)))).toEqual({ tag: "ok", value: e });
  expect(e.rootVerbs).toContain("rotate-cert"); expect(e.fleetVerbs).toContain("db-access");
  expect(JSON.stringify(e).toLowerCase()).not.toMatch(/"password"/);
  expect(parseEnrollment({ ...e, recordVersion: 9 }).tag).toBe("err");
  expect(parseEnrollment({ ...e, views: [{ ...v, sql: "delete from x limit 1" }] }).tag).toBe("err");
  expect(enrollmentText(e)).toContain("SHA256:abc");
});

test("a control with several probes says how they combine, and every control has one", () => {
  for (const c of baseline) expect(c.probes.length).toBeGreaterThan(0);
  const fw = find("firewall-active"), fwd = find("ssh-forwarding-limited"), aud = find("auditd-present");
  const v = (text: string) => ({ kind: "value", text }) as const, m = { kind: "missing" } as const;
  expect(fw.probes.length).toBe(4);
  expect(evaluateCheck(fw, [v("inactive"), v("inactive"), v("active"), m])).toBe("pass");      // ufw alone is a firewall
  expect(evaluateCheck(fw, [v("inactive"), v("inactive"), v("inactive"), v("table inet filter { chain input {")])).toBe("pass");   // so is a ruleset
  expect(evaluateCheck(fw, [v("inactive"), v("inactive"), v("inactive"), m])).toBe("fail");
  expect(evaluateCheck(fwd, [v("no"), v("yes")])).toBe("fail");   // agent forwarding counts, as the title says
  expect(evaluateCheck(fwd, [v("no"), v("no")])).toBe("pass");
  expect(evaluateCheck(aud, [v("exists"), v("inactive")])).toBe("fail");   // installed but not running is not auditing
  expect(evaluateCheck(aud, [v("exists"), v("active")])).toBe("pass");
  expect(evaluateCheck(aud, [v("exists"), { kind: "error", why: "x" }])).toBe("unknown");
});

test("the certificate control warns at 30 days left and a missing certificate is not a pass", () => {
  const c = find("tls-certificate-valid");
  expect(evaluateCheck(c, [{ kind: "value", text: "29" }])).toBe("fail");
  expect(evaluateCheck(c, [{ kind: "value", text: "30" }])).toBe("pass");
  expect(evaluateCheck(c, [{ kind: "missing" }])).toBe("fail");
});

test("a compliance run is pushed as one typed record that parses back, and the mail's nature says so", () => {
  const results = [{ check: { id: "a" }, result: "pass" }, { check: { id: "b" }, result: "fail" }, { check: { id: "c" }, result: "unknown" }];
  const rep = reportOf({ runId: "comply-1", pass: 1, fail: 1, unknown: 1, results });
  expect(rep.failingControls).toEqual(["b", "c"]); expect(rep.ledgerContractVersion).toBe(LEDGER_CONTRACT_VERSION);
  expect(parseComplianceReport(JSON.parse(JSON.stringify(rep)))).toEqual({ tag: "ok", value: rep });
  expect(parseComplianceReport({ ...rep, fail: -1 }).tag).toBe("err");
  expect(reportText(rep)).toContain("b, c");
  const subject = `${reportLabel(rep)} | box | 10.0.0.5`;
  const fm = toFleetMessage({ messageId: "id", subject, body: reportText(rep), queuedAt: "2026-12-24T00:00:00Z", ctx, addresses: ["10.0.0.5"], data: { runId: rep.runId, complianceReport: { ...rep } } }, "2026-12-24T00:01:00Z");
  expect(fm.nature.type).toBe("device.compliance.report"); expect(fm.nature.action).toBe("review"); expect(fm.severity).toBe("warn");
  expect(fm.kind).toBe("compliance-report"); expect(fm.correlation.runId).toBe("comply-1");
  expect(parseFleetMessage(JSON.parse(JSON.stringify(fm))).tag).toBe("ok");
  const clean = reportOf({ runId: "comply-2", pass: 1, fail: 0, unknown: 0, results: results.slice(0, 1) });
  expect(natureOf(COMPLIANCE_REPORT_LABEL, "info").action).toBe("none"); expect(reportLabel(clean)).not.toContain("WARN");
  expect(JSON.stringify(fleetMessageSchema)).toContain("complianceReport");
});

test("a certificate rotation is a typed mail that names the certificate it replaced", () => {
  const tls = { fingerprintSha256: "NEW", notAfter: "2036-01-01T00:00:00.000Z", previousFingerprintSha256: "OLD", rotatedAt: "2026-12-24T00:00:00.000Z" };
  const rec = certificateRotatedOf("box", "m-1", tls);
  expect(parseCertificateRotated(JSON.parse(JSON.stringify(rec)))).toEqual({ tag: "ok", value: rec });
  expect(parseCertificateRotated({ ...rec, tls: { ...tls, rotatedAt: 5 } }).tag).toBe("err");
  const n = natureOf(CERTIFICATE_ROTATED_LABEL, "info");
  expect(n.type).toBe("device.certificate.rotated"); expect(n.action).toBe("review");
});

test("the typed status carries the last acceptance run, the units, the queue and a pending upgrade", () => {
  const d = dir(), db = join(d, "ledger.db"), l = openLedger(db);
  l.startRun("r1", "standard", "m"); l.finishRun("r1", "reuse"); l.close();
  const st = deviceStatus(db, { units: { collector: "active", ssh: "active", deviceQuery: "active" }, mailQueue: 2, pendingUpgrade: "0.40.0" });
  expect(st.lastAcceptance).toMatchObject({ runId: "r1", verdict: "reuse" }); expect(st.lastAcceptance.finishedAt).not.toBe("");
  expect(st).toMatchObject({ mailQueue: 2, pendingUpgrade: "0.40.0", units: { deviceQuery: "active" } });
  expect(parseDeviceStatus(JSON.parse(JSON.stringify(st)))).toEqual({ tag: "ok", value: st });
  expect(deviceStatus(join(d, "none.db"), noLiveFacts).lastAcceptance.runId).toBe("");
});

test("the announcement and the enrollment say the catalog and views schemas are served, and an old mail says none", () => {
  const e = enrollmentOf({ host: "box", machineId: "m", addresses: ["10.0.0.5"], sshHostKeyFingerprint: "x", tls: noTlsInfo, views: [] });
  expect(e.deviceQuery.catalog).toEqual({ available: true, schemas: ["device", "views"], contractVersion: LEDGER_CONTRACT_VERSION });
  expect(JSON.stringify(fleetMessageSchema)).toContain("schemas");
  const { catalog: _drop, ...old } = JSON.parse(JSON.stringify(e.deviceQuery));
  expect(must(parseAnnouncement(old)).catalog).toEqual({ available: false, schemas: [], contractVersion: 0 });
  expect(parseAnnouncement({ ...old, catalog: { available: "yes" } }).tag).toBe("err");
});
