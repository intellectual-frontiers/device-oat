import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fc from "fast-check";
import { property } from "./prop.ts";
import { readinessCommand, advance, holdNote } from "../src/commands/readiness.ts";
import { pathsFor } from "../src/core/paths.ts";
import { querySql } from "../src/ledger/ledger.ts";
import { toFleetMessage, natureOf, fleetMessageSchema } from "../src/mail/fleet-message.ts";
import { bootHistory, driveFrom, mceEventCount, fsErrorCount, ioOf, psiAvg300, pstoreCount, supplyOf } from "../src/readiness/facts.ts";
import { continuitySignals, busiestWindow, powerQualityScore } from "../src/readiness/continuity.ts";
import { forecastSignals, theilSen, daysTo, forecastState } from "../src/readiness/forecast.ts";
import { baselineOf, readBaseline, runCanaries, scrub, stream, writeBaseline } from "../src/readiness/probes.ts";
import { bootSecondsOf, judgeRehearsal } from "../src/readiness/rehearsal.ts";
import { readinessDrill } from "../src/commands/readiness-drill.ts";
import { jobFits, jobsLine, parseJobs, readJobs } from "../src/readiness/jobs.ts";
import { judgeFacts, LIMITS, trendOf } from "../src/readiness/judge.ts";
import { CONFIRM, step, type Tracked } from "../src/readiness/machine.ts";
import { type DriveFacts, type Facts, type Seen, STATES, worstOf, type State } from "../src/readiness/model.ts";
import { bannerLine, changeLabel, changeOf, changeText, gaugesOf, oscalOf, parseReadinessChange, readinessChangeSchema } from "../src/readiness/report.ts";
import { appendHistory, parseReadinessStore, readHistory, readStore, writeStore } from "../src/readiness/store.ts";
import type { Change } from "../src/readiness/machine.ts";
import type { Component } from "../src/readiness/model.ts";

const T0 = Date.parse("2026-12-25T13:00:00Z");
const iso = (daysAgo: number, extraMin = 0): string => new Date(T0 - daysAgo * 86_400_000 + extraMin * 60_000).toISOString();
const drive = (o: Partial<DriveFacts> = {}): DriveFacts => ({ id: "nvme0", smartOk: true, wearPct: 3, spare: 100, spareThreshold: 10, criticalWarning: 0, mediaErrors: 0, unsafeShutdowns: 2, powerCycles: 300, powerOnHours: 900, reallocated: 0, pending: 0, uncorrectable: 0, crcErrors: 0, tempC: 40, ...o });
const facts = (o: Partial<Facts> = {}): Facts => ({
  recordVersion: 1, at: iso(0), bootId: "b", drives: [drive()], rootReadOnly: false, rootFreePct: 60, edacCorrected: 0, edacUncorrected: 0, mceLines14d: 0, oomKills: 0,
  psi: { cpuSome300: 1, memFull300: 0, ioFull300: 0 }, cpuTempC: 45, cpuTjmaxC: 100, throttleCount: 0, nics: [{ name: "eno1", carrier: true, carrierChanges: 2, packets: 100000, errors: 0 }],
  ntpSynced: true, failedUnits: 0, taint: 0, firmwareErrors14d: 0, bootsSeen14d: 1, uncleanBoots14d: 0, ...o,
});
const stateOf = (f: Facts, h: readonly Facts[], c: Component): Seen => judgeFacts(f, h).components.find((x) => x.component === c)?.state ?? "unknown";

// @satisfies 033-FR-001
test("a healthy machine is ready everywhere, and an unreadable component is unknown, not healthy", () => {
  const r = judgeFacts(facts(), []);
  expect(r.overall).toBe("ready");
  expect(r.components.map((c) => c.component)).toEqual(["power", "storage", "memory", "cpu-thermal", "network", "clock-os", "firmware"]);
  const blind = judgeFacts(facts({ drives: [], rootReadOnly: null, rootFreePct: null, psi: null, edacCorrected: null, edacUncorrected: null, mceLines14d: null, oomKills: null, cpuTempC: null, cpuTjmaxC: null, throttleCount: null, nics: [], ntpSynced: null, failedUnits: null, taint: null, firmwareErrors14d: null, bootsSeen14d: null, uncleanBoots14d: null }), []);
  expect(blind.components.every((c) => c.state === "unknown")).toBe(true);
  expect(blind.overall).toBe("unknown");
  expect(worstOf(["ready", "unknown", "degraded"])).toBe("degraded");
  expect(worstOf([])).toBe("unknown");
});

// @satisfies 033-FR-003
test("Venus: 67 unsafe shutdowns in 74 power cycles and an unclean boot make power at-risk on the first reading", () => {
  const venus = facts({ drives: [drive({ unsafeShutdowns: 67, powerCycles: 74 })], uncleanBoots14d: 1, bootsSeen14d: 3 });
  const r = judgeFacts(venus, []);
  const power = r.components.find((c) => c.component === "power");
  expect(power?.state).toBe("at-risk");
  expect(power?.signals.find((s) => s.id === "unsafe-shutdowns")?.state).toBe("at-risk");
  expect(power?.signals.find((s) => s.id === "unclean-boots-14d")?.state).toBe("degraded");
  expect(r.overall).toBe("at-risk");
  expect(stateOf(facts({ drives: [drive({ unsafeShutdowns: 67, powerCycles: 3000 })] }), [], "power")).toBe("ready");   // 67 in 3000 is a drive that is well used, not a power problem
});

// @satisfies 033-FR-003
test("counters are judged by what they did: new unsafe shutdowns, new media errors, and a counter that went down is ignored", () => {
  const old = facts({ at: iso(10), drives: [drive({ unsafeShutdowns: 2, mediaErrors: 0 })] });
  expect(stateOf(facts({ drives: [drive({ unsafeShutdowns: 5 })] }), [old], "power")).toBe("degraded");
  expect(stateOf(facts({ drives: [drive({ unsafeShutdowns: 12 })] }), [old], "power")).toBe("at-risk");
  expect(stateOf(facts({ drives: [drive({ mediaErrors: 1 })] }), [old], "storage")).toBe("at-risk");
  expect(stateOf(facts({ drives: [drive({ unsafeShutdowns: 1 })] }), [old], "power")).toBe("ready");   // replaced drive
  const ancient = facts({ at: iso(60), drives: [drive({ unsafeShutdowns: 0 })] });
  expect(stateOf(facts({ drives: [drive({ unsafeShutdowns: 5 })] }), [ancient], "power")).toBe("ready");   // outside the 30-day window
});

// @satisfies 033-FR-002
test("each component's signals say what they judge", () => {
  expect(stateOf(facts({ drives: [drive({ smartOk: false })] }), [], "storage")).toBe("failed");
  expect(stateOf(facts({ drives: [drive({ criticalWarning: 4 })] }), [], "storage")).toBe("failed");
  expect(stateOf(facts({ drives: [drive({ wearPct: 95 })] }), [], "storage")).toBe("at-risk");
  expect(stateOf(facts({ drives: [drive({ spare: 8, spareThreshold: 10 })] }), [], "storage")).toBe("at-risk");
  expect(stateOf(facts({ rootReadOnly: true }), [], "storage")).toBe("failed");
  expect(stateOf(facts({ rootFreePct: 4 }), [], "storage")).toBe("at-risk");
  expect(stateOf(facts({ edacUncorrected: 1 }), [], "memory")).toBe("failed");
  expect(stateOf(facts({ edacCorrected: 3 }), [], "memory")).toBe("degraded");
  expect(stateOf(facts({ mceLines14d: 6 }), [], "memory")).toBe("at-risk");
  expect(stateOf(facts({ psi: { cpuSome300: 1, memFull300: 25, ioFull300: 0 } }), [], "memory")).toBe("at-risk");
  expect(stateOf(facts({ cpuTempC: 95, cpuTjmaxC: 100 }), [], "cpu-thermal")).toBe("at-risk");
  expect(stateOf(facts({ cpuTempC: 90, cpuTjmaxC: 100 }), [], "cpu-thermal")).toBe("degraded");
  expect(stateOf(facts({ taint: 16 }), [], "cpu-thermal")).toBe("at-risk");
  expect(stateOf(facts({ nics: [{ name: "eno1", carrier: false, carrierChanges: 2, packets: 5, errors: 0 }] }), [], "network")).toBe("at-risk");
  expect(stateOf(facts({ nics: [{ name: "eno1", carrier: true, carrierChanges: 2, packets: 100000, errors: 500 }] }), [], "network")).toBe("at-risk");
  expect(stateOf(facts({ ntpSynced: false }), [], "clock-os")).toBe("degraded");
  expect(stateOf(facts({ failedUnits: 6 }), [], "clock-os")).toBe("at-risk");
  expect(stateOf(facts({ firmwareErrors14d: 12, taint: 512 }), [], "firmware")).toBe("degraded");
  expect(LIMITS.windowDays).toBe(30);
});

test("a thermal burst is not a fault: the margin is the median of the last readings", () => {
  const h = [1, 2, 3, 4, 5, 6, 7].map((i) => facts({ at: iso(0, -15 * (8 - i)), cpuTempC: 50 }));
  expect(stateOf(facts({ cpuTempC: 97 }), h, "cpu-thermal")).toBe("ready");
});

// @satisfies 033-FR-004
test("hysteresis: worse needs two sightings, failed none, better six, and unknown changes nothing", () => {
  let t: Tracked | null = null; const at = "2026-12-25T00:00:00Z";
  t = step(t, "ready", at).next;
  const a = step(t, "at-risk", at); expect(a.change).toBeNull(); t = a.next;
  const b = step(t, "degraded", at); expect(b.change?.to).toBe("degraded"); t = b.next;   // the milder of the two
  for (let i = 0; i < CONFIRM.better - 1; i++) { const r = step(t, "ready", at); expect(r.change).toBeNull(); t = r.next; }
  const c = step(t, "ready", at); expect(c.change?.to).toBe("ready"); t = c.next;
  expect(step(t, "failed", at).change?.to).toBe("failed");
  expect(step(t, "unknown", at).change).toBeNull();
  // a flap is absorbed: worse, then back, never changes the state
  let f: Tracked = { state: "ready", since: at, pending: null };
  for (const o of ["degraded", "ready", "degraded", "ready"] as const) { const r = step(f, o, at); expect(r.change).toBeNull(); f = r.next; }
  expect(f.state).toBe("ready");
  // better observations of mixed grade settle on the worst of them
  let g: Tracked = { state: "failed", since: at, pending: null }; const seq: State[] = ["ready", "ready", "degraded", "ready", "ready", "ready"];
  let last: Change | null = null; for (const o of seq) { const r = step(g, o, at); g = r.next; last = r.change ?? last; }
  expect(last?.to).toBe("degraded");
  expect(step(null, "unknown", at).change).toBeNull();
});

test("trend compares the newest third of the history with the oldest", () => {
  expect(trendOf([0, 0, 0, 1, 2, 2])).toBe("rising");
  expect(trendOf([2, 2, 1, 0, 0, 0])).toBe("falling");
  expect(trendOf([1, 1, 1, 1, 1, 1])).toBe("steady");
  expect(trendOf([0, 1])).toBe("unknown");
});

// @satisfies 033-FR-005
test("a change makes one typed mail with a nature, a subject that carries the tone, and a parser that round-trips it", () => {
  const venus = judgeFacts(facts({ drives: [drive({ unsafeShutdowns: 67, powerCycles: 74 })], uncleanBoots14d: 1 }), []);
  const { changes } = advance(venus, {});
  const change = changeOf(venus, changes, null);
  expect(change).not.toBeNull();
  if (change === null) return;
  expect(change.direction).toBe("worse");
  expect(change.changes.map((c) => c.component)).toEqual(["power"]);   // the others' first reading was ready: no mail for them
  expect(changeLabel(change)).toBe("READINESS WORSE AT-RISK | WARN");
  expect(changeText(change)).toContain("power");
  expect(natureOf(changeLabel(change), "warn")).toMatchObject({ type: "device.readiness.worse", action: "review" });
  expect(natureOf("READINESS WORSE FAILED", "bad").action).toBe("act");
  expect(natureOf("READINESS BETTER ready", "info")).toMatchObject({ type: "device.readiness.better", action: "none" });
  const parsed = parseReadinessChange(JSON.parse(JSON.stringify(change)));
  expect(parsed.tag === "ok" && JSON.stringify(parsed.value) === JSON.stringify(change)).toBe(true);
  expect(parseReadinessChange({ ...change, direction: "sideways" }).tag).toBe("err");
  const ready = judgeFacts(facts(), []);
  expect(changeOf(ready, advance(ready, {}).changes, null)).toBeNull();   // a ready machine seen for the first time sends nothing
  expect(readinessChangeSchema["required"]).toContain("current");
  const props = fleetMessageSchema["properties"];
  expect(JSON.stringify(props)).toContain("readinessNow");
});

// @satisfies 033-FR-005
test("every fleet mail carries the readiness as of the last run", () => {
  const ctx = { host: "h", model: "m", serial: "", mac: "", fingerprint: "", bios: "", at: iso(0), readiness: { at: iso(0), overall: "degraded" as const, components: [{ component: "power" as const, state: "at-risk" as const }] } };
  const m = toFleetMessage({ messageId: "1", subject: "INTERROGATION x | h | 10.0.0.1", body: "b", queuedAt: iso(0), ctx, addresses: ["10.0.0.1"] }, iso(0));
  expect(m.data["readinessNow"]).toMatchObject({ overall: "degraded" });
});

// @satisfies 033-FR-006
test("the banner is one line and says why", () => {
  const r = judgeFacts(facts({ drives: [drive({ unsafeShutdowns: 67, powerCycles: 74 })] }), []);
  const line = bannerLine(r);
  expect(line.split("\n").filter((l) => l !== "")).toHaveLength(1);
  expect(line).toContain("AT-RISK");
  expect(line).toContain("67 unsafe shutdowns");
});

// @satisfies 033-FR-007
test("OpenTelemetry gauges and an OSCAL document come from the same report", () => {
  const r = judgeFacts(facts({ drives: [drive({ unsafeShutdowns: 67, powerCycles: 74 })] }), []);
  const g = gaugesOf(r);
  expect(g.find((x) => x.name === "device.readiness.state" && x.attrs["component"] === "power")?.value).toBe(2);
  expect(g.find((x) => x.name === "device.readiness.state" && x.attrs["component"] === "device")?.value).toBe(2);
  expect(g.some((x) => x.name === "device.readiness.signal" && x.attrs["signal"] === "unsafe-shutdowns" && x.value === 67)).toBe(true);
  let n = 0; const doc = oscalOf(r, "venus", () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`);
  const ar = doc["assessment-results"];
  expect(JSON.stringify(ar)).toContain('"oscal-version":"1.1.2"');
  expect(JSON.stringify(ar)).toContain("pe-11_obj");
  expect(JSON.stringify(ar)).toContain('"state":"not-satisfied"');
  expect(JSON.stringify(ar)).toContain("67 unsafe shutdowns");
});

// @satisfies 033-FR-010
test("history and state survive a restart; the history is bounded; a torn line is skipped", () => {
  const d = mkdtempSync(join(tmpdir(), "rd-"));
  for (let i = 0; i < 5; i++) appendHistory(d, facts({ at: iso(5 - i) }), 3);
  const h = readHistory(d);
  expect(h.map((f) => f.at)).toEqual([iso(3), iso(2), iso(1)]);
  writeFileSync(join(d, "readiness-history.jsonl"), `${readFileSync(join(d, "readiness-history.jsonl"), "utf8")}{"torn`);
  expect(readHistory(d)).toHaveLength(3);
  const r = judgeFacts(facts(), []);
  writeStore(d, { recordVersion: 1, updatedAt: r.at, overall: "ready", components: advance(r, {}).tracked });
  expect(readStore(d).components["power"]?.state).toBe("ready");
  expect(readStore(mkdtempSync(join(tmpdir(), "rd-"))).updatedAt).toBe("");
});

test("the readers of text a machine wrote", () => {
  expect(psiAvg300("some avg10=0.00 avg60=1.00 avg300=12.50 total=1\nfull avg10=0.00 avg60=0.00 avg300=3.25 total=1\n", "full")).toBe(3.25);
  expect(psiAvg300("", "some")).toBeNull();
  const j = { smart_status: { passed: true }, nvme_smart_health_information_log: { percentage_used: 4, unsafe_shutdowns: 67, power_cycles: 74, media_errors: 0, critical_warning: 0, available_spare: 100, available_spare_threshold: 10 }, temperature: { current: 41 }, power_on_time: { hours: 500 } };
  expect(driveFrom("nvme0", j)).toMatchObject({ unsafeShutdowns: 67, powerCycles: 74, wearPct: 4, tempC: 41 });
  expect(driveFrom("sda", {})).toBeNull();
  const boot = (daysAgo: number, prev: string): string => JSON.stringify({ timeUnixNano: `${Math.floor((T0 - daysAgo * 86_400_000) / 1000)}000000000`, attributes: { event: "boot", previous_boot: prev } });
  expect(bootHistory([boot(1, "unclean-idle"), boot(3, "clean-stop"), boot(30, "unclean-busy"), "junk"].join("\n"), T0)).toMatchObject({ boots: 2, unclean: 1, kinds: "unclean-idle 1" });
  expect(bootHistory([boot(1, "unclean-idle"), boot(20, "clean-stop"), boot(40, "x")].join("\n"), T0).times.map((x) => x.unclean)).toEqual([true, false]);   // the last 30 days, oldest line first
});

// @satisfies 033-FR-008
// @satisfies 033-FR-009
test("integration: a run on a machine tree writes the ledger table, the banner, the OSCAL file and the history, and a second run is quiet", async () => {
  const root = mkdtempSync(join(tmpdir(), "cors-"));
  const sys = (p: string, v: string): void => { mkdirSync(join(root, p, ".."), { recursive: true }); writeFileSync(join(root, p), v); };
  sys("sys/devices/system/edac/mc/mc0/ce_count", "3\n"); sys("sys/devices/system/edac/mc/mc0/ue_count", "0\n");
  sys("sys/class/net/eno1/device/x", ""); sys("sys/class/net/eno1/carrier", "1\n"); sys("sys/class/net/eno1/carrier_changes", "2\n"); sys("sys/class/net/eno1/statistics/rx_packets", "50000\n"); sys("sys/class/net/eno1/statistics/tx_packets", "50000\n"); sys("sys/class/net/eno1/statistics/rx_errors", "0\n"); sys("sys/class/net/eno1/statistics/tx_errors", "0\n");
  sys("proc/pressure/cpu", "some avg10=0 avg60=0 avg300=1.00 total=1\n"); sys("proc/pressure/memory", "some avg10=0 avg60=0 avg300=0 total=1\nfull avg10=0 avg60=0 avg300=0 total=1\n"); sys("proc/pressure/io", "some avg10=0 avg60=0 avg300=0 total=1\nfull avg10=0 avg60=0 avg300=0 total=1\n");
  sys("proc/sys/kernel/tainted", "0\n"); sys("proc/mounts", "/dev/sda1 / ext4 rw,relatime 0 0\n");
  const old = process.env["DEVICE_OAT_ROOT"]; process.env["DEVICE_OAT_ROOT"] = root;
  try {
    const paths = pathsFor(root);
    const opts = { json: false, oscal: false, banner: true, mail: false, telemetryEndpoint: "http://127.0.0.1:9" };
    expect(await readinessCommand(paths, opts)).toBe(0);
    const ledger = join(paths.var, "ledger.db");
    const rows = querySql(ledger, "select component, state from oat_readiness order by component");
    expect(rows.map((r) => r["component"])).toEqual(["clock-os", "cpu-thermal", "device", "firmware", "memory", "network", "power", "storage"]);
    expect(querySql(ledger, "select state from oat_readiness where component = 'memory'")).toEqual([{ state: "degraded" }]);   // 3 corrected memory errors
    expect(querySql(ledger, "select component from oat_readiness_attention").map((r) => r["component"])).toContain("memory");
    expect(readFileSync(join(paths.var, "readiness.banner"), "utf8")).toContain("device-ops readiness:");
    expect(readFileSync(join(paths.reports, "readiness.oscal.json"), "utf8")).toContain("assessment-results");
    expect(readHistory(paths.var)).toHaveLength(1);
    expect(await readinessCommand(paths, opts)).toBe(0);
    expect(readHistory(paths.var)).toHaveLength(2);
    // no new corrected errors since the first reading: the machine starts to improve, but one sighting does not clear it
    expect(readStore(paths.var).components["memory"]).toMatchObject({ state: "degraded", pending: { dir: "better", count: 1 } });
  } finally { if (old === undefined) delete process.env["DEVICE_OAT_ROOT"]; else process.env["DEVICE_OAT_ROOT"] = old; }
});

test("prop-readiness-round-trip", async () => {
  await property("prop-readiness-round-trip", fc.record({ s: fc.constantFrom(...STATES), n: fc.nat(100), word: fc.stringMatching(/^[a-z]{1,8}$/) }), (v) => {
    const f = facts({ drives: [drive({ unsafeShutdowns: v.n, powerCycles: 70, wearPct: v.n })], failedUnits: v.n % 7, firmwareErrors14d: v.n });
    const r = judgeFacts(f, []);
    const ch = changeOf(r, advance(r, {}).changes, null);
    if (ch === null) return r.overall === "ready";
    const p = parseReadinessChange(JSON.parse(JSON.stringify(ch)));
    const st = parseReadinessStore(JSON.parse(JSON.stringify({ recordVersion: 1, updatedAt: r.at, overall: r.overall, components: advance(r, {}).tracked })));
    return p.tag === "ok" && JSON.stringify(p.value) === JSON.stringify(ch) && st.tag === "ok";
  });
});
test("prop-readiness-total", async () => {
  await property("prop-readiness-total", fc.jsonValue(), (j) => { const a = parseReadinessChange(j), b = parseReadinessStore(j), c = parseJobs(j); return (a.tag === "ok" || a.tag === "err") && (b.tag === "ok" || b.tag === "err") && (c.tag === "ok" || c.tag === "err"); });
});

// @satisfies 033-FR-002
test("a restart nobody commanded with no new unsafe shutdown is said not to be a power cut", () => {
  const old = facts({ at: iso(2), drives: [drive({ unsafeShutdowns: 67, powerCycles: 167 })] });
  const now = facts({ drives: [drive({ unsafeShutdowns: 67, powerCycles: 168 })], uncleanBoots14d: 2, bootsSeen14d: 2, uncleanKinds: "unclean-idle 1, unclean-busy 1" });
  const note = judgeFacts(now, [old]).components.find((c) => c.component === "power")?.signals.find((s) => s.id === "unclean-boots-14d")?.note ?? "";
  expect(note).toContain("unclean-busy 1");
  expect(note).toContain("not a power cut");
  const cut = facts({ drives: [drive({ unsafeShutdowns: 69, powerCycles: 168 })], uncleanBoots14d: 2 });
  expect(judgeFacts(cut, [old]).components.find((c) => c.component === "power")?.signals.find((s) => s.id === "unclean-boots-14d")?.note ?? "").not.toContain("not a power cut");
});

// @satisfies 033-FR-004
test("a state held by hysteresis says so, in the note and in the banner", () => {
  const at = "2026-12-25T00:00:00Z";
  let t: Tracked = { state: "degraded", since: at, pending: null };
  t = step(t, "ready", at).next;
  expect(holdNote("ready", t)).toBe("held at degraded until 6 clean readings in a row (1 so far); the signals now say ready");
  expect(holdNote("ready", { state: "ready", since: at, pending: null })).toBe("");
  const r = judgeFacts(facts(), []);
  const held = { ...r, overall: "degraded" as const, components: r.components.map((c) => (c.component === "clock-os" ? { ...c, state: "degraded" as const, trend: "falling" as const, note: holdNote("ready", t) } : c)) };
  expect(bannerLine(held)).toContain("held at degraded until 6 clean readings");
  expect(bannerLine(held)).toContain("clock-os degraded (recovering)");
});

// @satisfies 033-FR-019
test("Theil-Sen: the median slope ignores an outlier and the interval brackets it; too little history says nothing", () => {
  const D = 86_400_000;
  const line = Array.from({ length: 40 }, (_, i) => ({ t: i * D, y: 10 + 0.5 * i }));
  const fit = theilSen(line);
  expect(fit?.slope).toBeCloseTo(0.5, 5);
  const spiked = line.map((p, i) => (i === 20 ? { ...p, y: 500 } : p));
  expect(theilSen(spiked)?.slope).toBeCloseTo(0.5, 1);
  expect(theilSen(line.slice(0, 10))).toBeNull();
  expect(daysTo(30, 90, 0.5, true)).toBe(120);
  expect(daysTo(30, 90, -0.5, true)).toBeNull();
  expect(daysTo(95, 90, 0.5, true)).toBe(0);
  expect(forecastState(20, 40)).toBe("at-risk");
  expect(forecastState(60, 100)).toBe("degraded");
  expect(forecastState(null, null)).toBe("ready");
});

// @satisfies 033-FR-019
test("a drive wearing 2% a day says about 25 days to 90%, and a flat series says it is not heading anywhere", () => {
  const hist = Array.from({ length: 60 }, (_, i) => facts({ at: iso(14 - i * (14 / 60)), drives: [drive({ wearPct: 40 + Math.round(i * 0.5) })] }));
  const now = facts({ drives: [drive({ wearPct: 70 })] });
  const wear = forecastSignals(now, hist).find((s) => s.id === "forecast-wear");
  expect(wear?.state).toBe("at-risk");
  expect(wear?.note).toContain("90% in about");
  const flat = Array.from({ length: 60 }, (_, i) => facts({ at: iso(14 - i * (14 / 60)) }));
  const calm = forecastSignals(facts(), flat);
  expect(calm.every((s) => s.state === "ready")).toBe(true);
  expect(calm.find((s) => s.id === "forecast-wear")?.note).toContain("not heading");
  expect(stateOf(now, hist, "storage")).toBe("at-risk");   // the forecast reaches the component
  expect(forecastSignals(now, hist.slice(0, 5))).toEqual([]);
});

// @satisfies 033-FR-011
test("power quality: a score from unclean boots a week, and unclean boots at one hour of day are named", () => {
  expect(powerQualityScore(0, 30)).toBe(100);
  expect(powerQualityScore(4, 28)).toBe(75);
  expect(powerQualityScore(40, 28)).toBe(0);
  const at = (h: number, d: number): string => `2026-12-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:10:00.000Z`;
  const clustered = [2, 3, 5, 9, 12].map((d) => ({ at: at(2, d), unclean: true }));
  expect(busiestWindow(clustered)).toEqual({ startHour: 0, count: 5 });
  const sigs = continuitySignals(facts({ bootTimes: [...clustered, { at: at(14, 20), unclean: false }] }));
  expect(sigs.find((s) => s.id === "unclean-boot-hour")?.state).toBe("degraded");
  expect(sigs.find((s) => s.id === "unclean-boot-hour")?.note).toContain("a timer, a breaker or a neighbour");
  const spread = [1, 5, 9, 13, 17].map((h, i) => ({ at: at(h, 2 + i), unclean: true }));
  expect(continuitySignals(facts({ bootTimes: spread })).find((s) => s.id === "unclean-boot-hour")?.state).toBe("ready");
  expect(continuitySignals(facts())).toEqual([]);   // an older reading has no boot times
});

// @satisfies 033-FR-018
test("job fit: unfit where a needed component is worse than the job tolerates, watch where it is at the limit and rising", () => {
  const parsed = parseJobs({ recordVersion: 1, jobs: [{ name: "web-service", needs: { storage: "degraded", power: "ready" } }, { name: "build", needs: { "cpu-thermal": "degraded" } }] });
  expect(parsed.tag).toBe("ok");
  if (parsed.tag !== "ok") return;
  const venus = judgeFacts(facts({ drives: [drive({ unsafeShutdowns: 67, powerCycles: 74 })], uncleanBoots14d: 1 }), []);
  const fits = jobFits(parsed.value, venus);
  expect(fits.find((f) => f.name === "web-service")?.fit).toBe("unfit");
  expect(fits.find((f) => f.name === "web-service")?.because.join(" ")).toContain("power is at-risk, the job tolerates ready");
  expect(fits.find((f) => f.name === "build")?.fit).toBe("fit");
  expect(jobsLine(fits)).toBe("jobs: web-service unfit");
  expect(jobsLine([])).toBe("");
  expect(parseJobs({ recordVersion: 1, jobs: [{ name: "x", needs: { bogus: "ready" } }] }).tag).toBe("err");
  expect(parseJobs({ recordVersion: 1, jobs: [{ name: "x", needs: {} }] }).tag).toBe("err");
  expect(readJobs(mkdtempSync(join(tmpdir(), "jobs-")))).toEqual({ tag: "ok", value: [] });
});

// @satisfies 033-FR-018
test("readinessCommand reads jobs.json, adds the jobs to the banner, the ledger and the gauges", async () => {
  const root = mkdtempSync(join(tmpdir(), "ready-jobs-")), paths = pathsFor(join(root, "state"));
  mkdirSync(paths.var, { recursive: true });
  writeFileSync(join(paths.var, "jobs.json"), JSON.stringify({ recordVersion: 1, jobs: [{ name: "serve", needs: { storage: "ready" } }] }));
  const prev = process.env["DEVICE_OAT_ROOT"]; process.env["DEVICE_OAT_ROOT"] = root;
  try { expect(await readinessCommand(paths, { json: false, oscal: false, banner: false, mail: false, telemetryEndpoint: "" })).toBe(0); } finally { if (prev === undefined) delete process.env["DEVICE_OAT_ROOT"]; else process.env["DEVICE_OAT_ROOT"] = prev; }
  expect(readFileSync(join(paths.var, "readiness.banner"), "utf8")).toMatch(/jobs: /);
  const rows = querySql(join(paths.var, "ledger.db"), "SELECT component FROM oat_readiness WHERE component LIKE 'job:%'");
  expect(rows).toEqual([{ component: "job:serve" }]);
});

// @satisfies 033-FR-012
test("canaries: a checksummed block and a memory pattern pass on a healthy machine, the baseline is the machine's own, and a drift is named", () => {
  const dir = mkdtempSync(join(tmpdir(), "canary-"));
  const k = runCanaries(dir);
  expect(k.checksumOk).toBe(true);
  expect(k.memoryBad).toBe(0);
  expect(k.fsyncMs).toBeGreaterThanOrEqual(0);
  expect(stream(3, 64)).toEqual(stream(3, 64));
  expect(stream(3, 64)).not.toEqual(stream(4, 64));
  const b = baselineOf([2, 2.2, 1.9, 2.1, 2, 2.3, 1.8]);
  expect(b.medianMs).toBe(2);
  expect(readBaseline(dir)).toBeNull();
  writeBaseline(dir, b);
  expect(readBaseline(dir)).toEqual(b);
  const c = (fsyncMs: number, extra: object = {}): Facts => facts({ canary: { fsyncMs, checksumOk: true, memoryBad: 0, baselineMs: b.medianMs, baselineMadMs: b.madMs, ...extra } });
  expect(stateOf(c(2.1), [], "storage")).toBe("ready");
  expect(stateOf(c(5), [], "storage")).toBe("degraded");
  expect(stateOf(c(40), [], "storage")).toBe("at-risk");
  expect(stateOf(c(2, { checksumOk: false }), [], "storage")).toBe("failed");
  expect(stateOf(c(2, { memoryBad: 3 }), [], "memory")).toBe("failed");
  expect(judgeFacts(facts({ canary: { fsyncMs: 50, checksumOk: true, memoryBad: 0, baselineMs: null, baselineMadMs: null } }), []).components.find((x) => x.component === "storage")?.state).toBe("ready");   // still learning
});

// @satisfies 033-FR-017
test("scrub corpus: written once, re-read clean, and a changed or missing file is counted", () => {
  const dir = mkdtempSync(join(tmpdir(), "scrub-"));
  expect(scrub(dir)).toEqual({ files: 16, bad: 0 });
  expect(scrub(dir)).toEqual({ files: 16, bad: 0 });
  const f = join(dir, "scrub", "f03.bin");
  writeFileSync(f, new Uint8Array(65536));   // silent corruption
  rmSync(join(dir, "scrub", "f05.bin"));
  expect(scrub(dir)).toEqual({ files: 16, bad: 2 });
  expect(stateOf(facts({ scrub: { files: 16, bad: 1 } }), [], "storage")).toBe("at-risk");
  expect(stateOf(facts({ scrub: { files: 16, bad: 2 } }), [], "storage")).toBe("failed");
});

// @satisfies 033-FR-015
test("a reboot rehearsal: daemons that did not return, a stop not seen as clean and a slower boot are named", () => {
  const pending = { at: iso(0), bootId: "old", daemons: ["sshd.service", "cron.service", "device-query.service"] };
  const ok = judgeRehearsal(pending, iso(0), ["sshd.service", "cron.service", "device-query.service"], true, 31.2, null);
  expect(ok).toEqual({ at: iso(0), bootSeconds: 31.2, cleanStop: true, missing: [], previousBootSeconds: null });
  expect(stateOf(facts({ rehearsal: ok }), [], "clock-os")).toBe("ready");
  const lost = judgeRehearsal(pending, iso(0), ["sshd.service"], true, 30, ok);
  expect(lost.missing).toEqual(["cron.service", "device-query.service"]);
  expect(stateOf(facts({ rehearsal: lost }), [], "clock-os")).toBe("degraded");
  expect(stateOf(facts({ rehearsal: { ...ok, cleanStop: false } }), [], "clock-os")).toBe("at-risk");
  expect(stateOf(facts({ rehearsal: { ...ok, bootSeconds: 60, previousBootSeconds: 31 } }), [], "clock-os")).toBe("degraded");
  expect(bootSecondsOf("Startup finished in 4.5s (firmware) + 2.1s (loader) + 6.4s (kernel) + 18.2s (userspace) = 31.2s")).toBe(31.2);
  expect(bootSecondsOf("Startup finished in 1min 3.2s = 1min 3.2s")).toBe(63.2);
  expect(bootSecondsOf("nothing")).toBeNull();
});

// @satisfies 033-FR-020
test("what the kernel and the supply say without being asked: pstore, file system errors, mains, battery and busy time", () => {
  const dir = mkdtempSync(join(tmpdir(), "sys-"));
  const put = (p: string, t: string): void => { mkdirSync(join(dir, p, ".."), { recursive: true }); writeFileSync(join(dir, p), t); };
  expect(pstoreCount(dir)).toBeNull();
  put("sys/fs/pstore/dmesg-ramoops-0", "oops");
  expect(pstoreCount(dir)).toBe(1);
  put("sys/fs/ext4/sda1/errors_count", "3\n");
  expect(fsErrorCount(dir)).toBe(3);
  put("sys/class/power_supply/AC/type", "Mains\n"); put("sys/class/power_supply/AC/online", "0\n"); put("sys/class/power_supply/BAT0/type", "Battery\n"); put("sys/class/power_supply/BAT0/capacity", "8\n");
  expect(supplyOf(dir)).toEqual({ onMains: false, batteryPct: 8 });
  put("sys/block/nvme0n1/stat", "100 0 800 50 100 0 800 20 0 700 90 0 0 0 0 0 0\n"); put("sys/block/loop0/stat", "9 0 0 0 0 0 0 0 0 9 0 0 0 0 0 0 0\n");
  expect(ioOf(dir)).toEqual({ ios: 200, busyMs: 700 });
  const sigs = (f: Facts, h: readonly Facts[] = []) => judgeFacts(f, h).components.flatMap((c) => c.signals);
  expect(sigs(facts({ pstoreRecords: 2 })).find((s) => s.id === "pstore-records")?.state).toBe("at-risk");
  expect(sigs(facts({ pstoreRecords: 0 })).find((s) => s.id === "pstore-records")?.state).toBe("ready");
  expect(sigs(facts({ fsErrors: 1 })).find((s) => s.id === "filesystem-errors")?.state).toBe("at-risk");
  expect(sigs(facts({ supply: { onMains: false, batteryPct: 8 } })).filter((s) => s.component === "power").map((s) => `${s.id} ${s.state}`)).toEqual(expect.arrayContaining(["mains degraded", "battery at-risk"]));
  const before = facts({ at: iso(0, -15), io: { ios: 1000, busyMs: 1000 } });
  expect(sigs(facts({ io: { ios: 1400, busyMs: 1000 + 400 * 120 } }), [before]).find((s) => s.id === "io-busy-per-operation")?.state).toBe("at-risk");
  expect(sigs(facts({ io: { ios: 1400, busyMs: 1400 } }), [before]).find((s) => s.id === "io-busy-per-operation")?.state).toBe("ready");
  expect(sigs(facts({ io: { ios: 1010, busyMs: 9000 } }), [before]).find((s) => s.id === "io-busy-per-operation")).toBeUndefined();   // too few operations to say
});

// @satisfies 033-FR-021
test("the drill raises a synthetic fault through the real path, touches no real state and says DRILL in its mail", async () => {
  const root = mkdtempSync(join(tmpdir(), "drill-")), paths = pathsFor(join(root, "state"));
  const r = await readinessDrill(paths, false);
  expect(r.steps.map((s) => s.step)).toEqual(["judge", "state machine", "banner", "history", "ledger", "oscal", "mail record"]);
  expect(r.steps.filter((s) => !s.ok)).toEqual([]);
  expect(r.ok).toBe(true);
  expect(readHistory(paths.var)).toEqual([]);   // the real history was not touched
});

// @satisfies 033-FR-002
test("a firmware error record is one event however many lines it has, and the same record at the next boot is the same event", () => {
  const record = ["BERT: Error records from previous boot:", "[Hardware Error]: event severity: fatal", "[Hardware Error]:  Error 0, type: fatal", "[Hardware Error]:   section_type: Firmware Error Record Reference", "[Hardware Error]:  Record Identifier: 8f87f311-c998-4d9e-a0c4-6065518c4f6d", ...Array.from({ length: 32 }, (_, i) => `[Hardware Error]: 000${i.toString(16).padStart(5, "0")}: 0000`), "BERT: Total records found: 1"];
  expect(mceEventCount(record)).toBe(1);
  expect(mceEventCount([...record, ...record])).toBe(1);   // replayed at the next boot
  expect(mceEventCount(["mce: [Hardware Error]: Machine check events logged", "mce: [Hardware Error]: Machine check events logged"])).toBe(2);
  expect(mceEventCount(["[Hardware Error]: event severity: fatal", "BERT: Skipped 1 error records"])).toBe(1);
  expect(mceEventCount([])).toBe(0);
});
