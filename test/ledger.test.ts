import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isReadOnlySql, openLedger, querySql } from "../src/ledger/ledger.ts";

const mk = () => join(mkdtempSync(join(tmpdir(), "dops-led-")), "ledger.db");

test("runs, findings and components round-trip through the ledger", () => {
  const p = mk(); const l = openLedger(p);
  l.startRun("r1", "standard", "m1");
  l.addFinding({ runId: "r1", severity: "fail", code: "memory-failed", subject: "machine", message: "x", traceId: "t1" });
  l.addComponents([{ runId: "r1", phase: "before", kind: "disk", id: "S1", detail: "nvme0n1" }, { runId: "r1", phase: "after", kind: "disk", id: "S1", detail: "nvme0n1" }]);
  l.finishRun("r1", "retire"); l.close();
  expect(querySql(p, "select verdict from device_runs")[0]).toEqual({ verdict: "retire" });
  expect(querySql(p, "select count(*) as n from device_findings where severity='fail' and trace_id='t1'")[0]).toEqual({ n: 1 });
});
test("the flight ring keeps only the newest rows", () => {
  const p = mk(); const l = openLedger(p);
  for (let i = 0; i < 20; i++) l.flight({ at: String(i), runId: "r", step: "memory", load1: 1, cpuC: null, memFreeMiB: 100, devices: 3 }, 5);
  l.close();
  const rows = querySql(p, "select at from device_flight order by id");
  expect(rows.length).toBe(5);
  expect(rows.at(-1)).toEqual({ at: "19" });
});
test("only a single SELECT is accepted by `sql`", () => {
  expect(isReadOnlySql("select 1")).toBe(true);
  expect(isReadOnlySql("select 1; drop table device_runs")).toBe(false);
  expect(isReadOnlySql("delete from device_runs")).toBe(false);
  expect(isReadOnlySql("with a as (select 1) select * from a")).toBe(true);
});
test("a ledger from a newer device-ops is refused, not damaged", () => {
  const p = mk(); const l = openLedger(p); l.db.exec("PRAGMA user_version=99"); l.close();
  expect(() => openLedger(p)).toThrow();
});
import { RULES } from "../src/evaluate/rules.ts";
test("rules return rows only for what is wrong, and every rule is valid SQL", () => {
  const p = mk(); const l = openLedger(p);
  l.startRun("r1", "standard", "m1");
  l.addComponents([{ runId: "r1", phase: "before", kind: "disk", id: "S1", detail: "d" }, { runId: "r1", phase: "before", kind: "usb", id: "U", detail: "u" }, { runId: "r1", phase: "after", kind: "usb", id: "U", detail: "u" }]);
  l.flight({ at: "2026-12-20T00:00:00.000Z", runId: "r1", step: "memory", load1: 1, cpuC: 95, memFreeMiB: 1, devices: 3001 });
  l.flight({ at: "2026-12-20T00:05:00.000Z", runId: "r1", step: "memory", load1: 1, cpuC: 60, memFreeMiB: 1, devices: 2001 });
  l.close();
  const hits = Object.fromEntries(RULES.map((r) => [r.name, querySql(p, r.sql("r1")).length]));
  expect(hits["vanished-parts"]).toBe(1);
  expect(hits["flight-gap"]).toBe(1);
  expect(hits["hot"]).toBe(1);
  expect(hits["device-count-dropped"]).toBe(1);
  expect(hits["failed-findings"]).toBe(0);
});
