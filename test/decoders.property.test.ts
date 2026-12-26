import { parseAuthLine } from "../src/security/logins.ts";
import { decodeRelease } from "../src/update/manifest.ts";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fc from "fast-check";
import { parseArgs } from "../src/cli.ts";
import { decodeSmart } from "../src/collect/smart.ts";
import { parseDimms } from "../src/collect/inventory.ts";
import { parseFwupd } from "../src/commands/firmware.ts";
import { array, bool, nullable, num, object, orElse, str } from "../src/core/decode.ts";
import { loadConfig, type Config } from "../src/core/config.ts";
import { parseMailConf } from "../src/mail/mail.ts";
import { parseComplianceReport, reportOf } from "../src/compliance/report.ts";
import { certificateRotatedOf, parseCertificateRotated } from "../src/install/rotate.ts";
import { enrollmentOf, parseEnrollment } from "../src/install/enroll.ts";
import { loadViews, parseDeviceView } from "../src/ledger/views.ts";
import { deviceStatus, parseDeviceStatus } from "../src/install/status.ts";
import { announcementOf, dbAccessOf, parseAnnouncement, parseDbAccess } from "../src/install/dbaccess.ts";
import { parseFleetMessage, toFleetMessage } from "../src/mail/fleet-message.ts";
import { decodeRows } from "../src/osq/query.ts";
import { loadState } from "../src/run/state.ts";
import { property } from "./prop.ts";

const scratch = <T>(f: (dir: string) => T): T => { const d = mkdtempSync(join(tmpdir(), "dops-prop-")); try { return f(d); } finally { rmSync(d, { recursive: true, force: true }); } };
const canon = (u: unknown): string => JSON.stringify(u, (_k, v: unknown) => (typeof v === "object" && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));
const word = fc.stringMatching(/^[A-Za-z0-9]{1,12}$/);

describe("decoder properties", () => {
  test("prop-combinators-round-trip", async () => {
    const shape = object({ a: str, b: num, c: array(bool), d: nullable(str), e: orElse(num, 7) });
    await property("prop-combinators-round-trip", fc.record({ a: fc.string(), b: fc.double({ noNaN: true, noDefaultInfinity: true }).filter((x) => !Object.is(x, -0)), c: fc.array(fc.boolean()), d: fc.option(fc.string(), { nil: null }), e: fc.integer() }), (v) => {
      const r = shape(JSON.parse(JSON.stringify(v)));
      return r.tag === "ok" && canon(r.value) === canon(v);
    });
  });
  test("prop-combinators-refuse-wrong-shape", async () => {
    const shape = object({ a: str, b: num });
    await property("prop-combinators-refuse-wrong-shape", fc.record({ a: fc.oneof(fc.integer(), fc.boolean(), fc.constant(null)), b: fc.string() }), (v) => shape(v).tag === "err");
  });
  test("prop-parse-args-total", async () => {
    await property("prop-parse-args-total", fc.array(fc.string(), { maxLength: 6 }), (argv) => typeof parseArgs(argv).tag === "string");
  });
  test("prop-mail-conf-round-trip", async () => {
    await property("prop-mail-conf-round-trip", fc.record({ user: word, pass: word, host: word, local: word }), (v) => {
      const text = `MAIL_TO=${v.local}@${v.host}.org\nMAIL_FROM=Device Ops Service <s-device-ops@corp.org>\nMAIL_SUBJECT_PREFIX=[${v.user}]\n`;
      const r = parseMailConf(text);
      return r.tag === "ok" && r.value.to === `${v.local}@${v.host}.org` && r.value.prefix === `[${v.user}]`;
    });
  });
  test("prop-mail-conf-total", async () => {
    await property("prop-mail-conf-total", fc.string({ maxLength: 300 }), (t) => { const r = parseMailConf(t); return r.tag === "ok" || r.tag === "err"; });
  });
  test("prop-fleet-message-round-trip", async () => {
    await property("prop-fleet-message-round-trip", fc.record({ body: fc.string({ maxLength: 200 }), host: word, n: fc.integer() }), (v) => {
      const m = toFleetMessage({ messageId: "i", subject: "READY | h | 1.2.3.4", body: v.body, queuedAt: "q", ctx: { host: v.host, model: "m", serial: "s", mac: "a", fingerprint: "f", bios: "b", at: "t" }, addresses: ["1.2.3.4"], data: { n: v.n } }, "s");
      const back = JSON.parse(JSON.stringify(m));
      const r = parseFleetMessage(back);
      return r.tag === "ok" && JSON.stringify(r.value) === JSON.stringify(m);
    });
  });
  test("prop-fleet-message-total", async () => {
    await property("prop-fleet-message-total", fc.jsonValue(), (j) => { const r = parseFleetMessage(j); return r.tag === "ok" || r.tag === "err"; });
  });
  test("prop-device-query-record-round-trip", async () => {
    await property("prop-device-query-record-round-trip", fc.record({ host: word, fp: word, user: word }), (v) => {
      const tls = { fingerprintSha256: v.fp, notAfter: "2030-01-01T00:00:00.000Z", previousFingerprintSha256: "", rotatedAt: "" };
      const a = announcementOf(v.host, "10.0.0.1", tls), d = dbAccessOf({ user: v.user, password: "p" }, v.host, "PEM", tls);
      const ra = parseAnnouncement(JSON.parse(JSON.stringify(a))), rd = parseDbAccess(JSON.parse(JSON.stringify(d)));
      return ra.tag === "ok" && JSON.stringify(ra.value) === JSON.stringify(a) && rd.tag === "ok" && JSON.stringify(rd.value) === JSON.stringify(d);
    });
  });
  test("prop-device-query-record-total", async () => {
    await property("prop-device-query-record-total", fc.jsonValue(), (j) => { const a = parseAnnouncement(j), d = parseDbAccess(j); return (a.tag === "ok" || a.tag === "err") && (d.tag === "ok" || d.tag === "err"); });
  });
  test("prop-device-status-round-trip", async () => {
    await property("prop-device-status-round-trip", fc.constant(0), () => { const st = deviceStatus("/nonexistent/ledger.db"), r = parseDeviceStatus(JSON.parse(JSON.stringify(st))); return r.tag === "ok" && JSON.stringify(r.value) === JSON.stringify(st); });
  });
  test("prop-device-status-total", async () => {
    await property("prop-device-status-total", fc.jsonValue(), (j) => { const r = parseDeviceStatus(j); return r.tag === "ok" || r.tag === "err"; });
  });
  test("prop-estate-records-round-trip", async () => {
    await property("prop-estate-records-round-trip", fc.record({ host: word, run: word, fp: word, n: fc.nat(50) }), (v) => {
      const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
      const tls = { fingerprintSha256: v.fp, notAfter: "2030-01-01T00:00:00.000Z", previousFingerprintSha256: "", rotatedAt: "" };
      const rep = reportOf({ runId: v.run, pass: v.n, fail: 1, unknown: 0, results: [{ check: { id: v.host }, result: "fail" }] }), cr = certificateRotatedOf(v.host, "m", tls);
      const view = parseDeviceView({ name: "svc_x1", version: v.n + 1, purpose: v.host, columns: [{ name: "a", type: "text" }], sql: "select 1 as a limit 1" });
      const en = enrollmentOf({ host: v.host, machineId: "m", addresses: ["10.0.0.1"], sshHostKeyFingerprint: v.fp, tls, views: view.tag === "ok" ? [view.value] : [] });
      const a = parseComplianceReport(JSON.parse(JSON.stringify(rep))), b = parseCertificateRotated(JSON.parse(JSON.stringify(cr))), c = parseEnrollment(JSON.parse(JSON.stringify(en))), d = parseDeviceView(JSON.parse(JSON.stringify(view.tag === "ok" ? view.value : null)));
      return a.tag === "ok" && same(a.value, rep) && b.tag === "ok" && same(b.value, cr) && c.tag === "ok" && same(c.value, en) && d.tag === "ok" && view.tag === "ok" && same(d.value, view.value);
    });
  });
  test("prop-estate-records-total", async () => {
    await property("prop-estate-records-total", fc.jsonValue(), (j) => {
      const tags = [parseComplianceReport(j).tag, parseCertificateRotated(j).tag, parseEnrollment(j).tag, parseDeviceView(j).tag];
      const dir = mkdtempSync(join(tmpdir(), "views-")); try { writeFileSync(join(dir, "v.json"), JSON.stringify(j) ?? "null"); loadViews(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
      return tags.every((t) => t === "ok" || t === "err");
    });
  });
  test("prop-smart-total", async () => {
    await property("prop-smart-total", fc.jsonValue(), (j) => { const r = decodeSmart(j); return r.tag === "available" || r.tag === "unavailable"; });
  });
  test("prop-rows-round-trip", async () => {
    await property("prop-rows-round-trip", fc.array(fc.dictionary(word, fc.string(), { maxKeys: 4 }), { maxLength: 5 }), (rows) => {
      const r = decodeRows(JSON.stringify(rows));
      return r.tag === "ok" && canon(r.value) === canon(rows);
    });
  });
  test("prop-rows-total", async () => {
    await property("prop-rows-total", fc.oneof(fc.string(), fc.jsonValue().map((j) => JSON.stringify(j))), (t) => { const r = decodeRows(t); return r.tag === "ok" || r.tag === "err"; });
  });
  test("prop-dimms-total", async () => {
    await property("prop-dimms-total", fc.string({ maxLength: 400 }), (t) => parseDimms(t).every((d) => typeof d.slot === "string" && typeof d.size === "string"));
  });
  test("prop-config-round-trip", async () => {
    const arb = fc.record({
      depth: fc.constantFrom("fast", "quick", "moderate", "standard", "thorough"), afterFirstRun: fc.constantFrom("poweroff", "stay"), removeMailKeyAtEnd: fc.boolean(),
      tjmax: fc.option(fc.integer({ min: 1, max: 150 }), { nil: null }), firmwareAutoUpdate: fc.constantFrom("install", "report"), otlpForward: fc.option(fc.webUrl(), { nil: null }),
    });
    await property("prop-config-round-trip", arb, (c: Config) => scratch((d) => { const p = join(d, "c.json"); writeFileSync(p, JSON.stringify(c)); return canon(loadConfig(p)) === canon(c); }), 60);
  });
  test("prop-config-total", async () => {
    await property("prop-config-total", fc.oneof(fc.string(), fc.jsonValue().map((j) => JSON.stringify(j))), (t) => scratch((d) => {
      const p = join(d, "c.json"); writeFileSync(p, t); const c = loadConfig(p);
      return ["fast", "quick", "moderate", "standard", "thorough"].includes(c.depth) && ["poweroff", "stay"].includes(c.afterFirstRun) && (c.tjmax === null || typeof c.tjmax === "number");
    }), 60);
  });
  const steps = fc.constantFrom("inventory", "smart-before", "wipe", "memory", "cpu", "disks", "smart-after", "verdict", "report");
  test("prop-state-round-trip", async () => {
    const arb = fc.oneof(
      fc.record({ tag: fc.constant("pending"), runId: word }),
      fc.record({ tag: fc.constant("running"), runId: word, step: steps, since: word, heartbeat: word }),
      fc.record({ tag: fc.constant("finished"), runId: word, at: word, verdict: word }),
      fc.record({ tag: fc.constant("crashed"), runId: word, step: steps, lastHeartbeat: word, count: fc.integer({ min: 0, max: 9 }) }),
    );
    await property("prop-state-round-trip", arb, (s) => scratch((d) => { const p = join(d, "s.json"); writeFileSync(p, JSON.stringify(s)); return canon(loadState(p)) === canon(s); }), 60);
  });
  test("prop-state-total", async () => {
    await property("prop-state-total", fc.oneof(fc.string(), fc.jsonValue().map((j) => JSON.stringify(j))), (t) => scratch((d) => {
      const p = join(d, "s.json"); writeFileSync(p, t); const s = loadState(p);
      return s === null || (typeof s === "object" && ["pending", "running", "finished", "crashed"].includes(s.tag) && typeof s.runId === "string");
    }), 100);
  });
  test("prop-auth-line-total", async () => {
    await property("prop-auth-line-total", fc.string({ maxLength: 300 }), (t) => { const e = parseAuthLine(t); return e === null || typeof e.tag === "string"; });
  });
  test("prop-release-total", async () => {
    await property("prop-release-total", fc.oneof(fc.string(), fc.jsonValue().map((j) => JSON.stringify(j))), (t) => { const r = decodeRelease(t); return r.tag === "ok" || r.tag === "err"; });
  });
  test("prop-fwupd-total", async () => {
    await property("prop-fwupd-total", fc.tuple(fc.oneof(fc.string(), fc.jsonValue().map((j) => JSON.stringify(j))), fc.oneof(fc.string(), fc.jsonValue().map((j) => JSON.stringify(j)))), ([a, b]) => Array.isArray(parseFwupd(a, b)));
  });
  test("kept seeds file is decodable", async () => { await property("prop-none", fc.constant(1), () => true, 1); expect(true).toBe(true); });
});
