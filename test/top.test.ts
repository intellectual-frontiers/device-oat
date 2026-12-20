import { describe, expect, test } from "bun:test";
import { headline, pickGlyphs, renderFrame, spark } from "../src/ui/top/render.ts";
import type { Snapshot } from "../src/ui/top/types.ts";

const base: Snapshot = { at: Date.UTC(2026, 11, 20, 16, 0, 0), host: "oat-x", addrs: ["10.0.0.5"], uptime: "up 1 min", phase: "testing", step: "cpu", stepIndex: 5, stepTotal: 9, elapsedS: 600, boundS: 3600, attempt: 1, verdict: null, heartbeatAgeS: 3,
  cpu: { tempC: 70, load1: 2, threads: 4, tempHist: [50, 60, 70], loadHist: [], throttle: 0 }, mem: { totalMiB: 8192, freeMiB: 4000, freeHist: [4100, 4000] },
  disks: [{ name: "sda", size: "100G", model: "TestDisk", role: "system", tempC: null }], nics: [{ name: "eth0", up: true, speed: "1G", addr: "10.0.0.5" }],
  remote: { ssh: true, collector: true, metrics: true, watchAccount: true, loginSeen: true, mailPending: 0 },
  heat: null, otel: { up: true, series: 10, names: 4, scrapeMs: 5, stored: { logs: 1, metrics: 2, traces: 3 }, lastWriteAgeS: 2, loadFromProm: 2, cpuTempFromProm: 70 }, mail: { sent: 2, queued: 2, rejected: 0, waiting: 0 }, findings: [], log: ["hello"] };
const strip = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, "");

describe("top screen", () => {
  for (const [cols, rows, g] of [[80, 25, "ascii"], [80, 25, "vt"], [132, 43, "full"], [100, 30, "full"], [60, 24, "ascii"]] as const) {
    test(`every line is exactly ${cols} wide and ${rows} rows (${g})`, () => {
      const f = renderFrame(base, { cols, rows, glyphs: g, color: true, view: "main" });
      expect(f.length).toBe(rows);
      for (const l of f) expect(strip(l).length).toBe(cols);
    });
  }
  test("the console glyph sets stay plain", () => {
    const ascii = renderFrame(base, { cols: 80, rows: 25, glyphs: "ascii", color: false, view: "main" }).join("");
    expect(/[^\x20-\x7e]/.test(ascii)).toBe(false);
  });
  test("shows emails and OpenTelemetry liveness", () => {
    const t = renderFrame(base, { cols: 80, rows: 25, glyphs: "ascii", color: false, view: "main" }).join("\n");
    expect(t).toContain("sent 2"); expect(t).toContain("OTel LIVE");
    const dead = renderFrame({ ...base, otel: { ...base.otel, up: false } }, { cols: 80, rows: 25, glyphs: "ascii", color: false, view: "main" }).join("\n");
    expect(dead).toContain("NOT RECEIVING");
  });
  test("headline words match the state", () => {
    expect(headline(base).text).toContain("leave it alone");
    expect(headline({ ...base, phase: "ready" }).text).toContain("REMOVE THE USB STICK");
    expect(headline({ ...base, heartbeatAgeS: 200 }).kind).toBe("bad");
    expect(headline({ ...base, findings: [{ severity: "fail", code: "x", message: "m" }] }).kind).toBe("bad");
  });
  test("glyph choice follows the locale and terminal", () => {
    expect(pickGlyphs({ TERM: "xterm-256color", LANG: "en_US.UTF-8" })).toBe("full");
    expect(pickGlyphs({ TERM: "linux", LANG: "C.UTF-8" })).toBe("vt");
    expect(pickGlyphs({ TERM: "xterm", LANG: "C" })).toBe("ascii");
    expect(pickGlyphs({ TERM: "dumb", LANG: "C.UTF-8" })).toBe("ascii");
    expect(pickGlyphs({ TERM: "xterm", LANG: "C.UTF-8" }, true)).toBe("ascii");
  });
  test("sparkline handles empty and flat data", () => { expect(spark([], 5, "ascii").length).toBe(5); expect(spark([3, 3, 3], 3, "full").length).toBe(3); });
  test("other views fill the screen too", () => { for (const view of ["log", "problems", "disks", "help"] as const) expect(renderFrame(base, { cols: 80, rows: 25, glyphs: "vt", color: false, view }).length).toBe(25); });
});

describe("heat on the screen", () => {
  const heat = { state: "easing", level: 50, cap: 100, tempC: 84, soft: 80, tjmax: 95, boostOff: true, simulated: false, noSensor: false, avgLevel: 70, running: true };
  test("easing off is said in words and shown in yellow", () => {
    const h = headline({ ...base, heat }); expect(h.kind).toBe("warn"); expect(h.text).toContain("EASING OFF: CPU 84C");
    const f = renderFrame({ ...base, heat }, { cols: 80, rows: 25, glyphs: "ascii", color: false, view: "main" }).join("\n");
    expect(f).toContain("LOAD 50%"); expect(f).toContain("turbo off");
  });
  test("paused, no sensor and simulated are all named", () => {
    expect(headline({ ...base, heat: { ...heat, state: "paused" } }).text).toContain("PAUSED FOR HEAT");
    expect(headline({ ...base, heat: { ...heat, state: "no-sensor", noSensor: true } }).text).toContain("no temperature sensor");
    expect(headline({ ...base, heat: { ...heat, state: "full", simulated: true } }).text).toContain("SIMULATED");
  });
});
