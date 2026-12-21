import { describe, expect, test } from "bun:test";
import { averageLevel, capAfterCrash, startGov, stepGov, type Gov } from "../src/thermal/governor.ts";

const run = (g: Gov, temps: readonly number[], soft: number): Gov => temps.reduce((s, t) => stepGov(s, t, soft, 2).state, g);
describe("load governor", () => {
  test("ramps up while there is headroom", () => { let g = startGov(); g = run(g, Array(40).fill(50), 80); expect(g.level).toBe(100); });
  test("never goes above the cap", () => { const g = run(startGov(50), Array(60).fill(50), 80); expect(g.level).toBe(50); });
  test("eases off when sustained warm, one step at a time", () => {
    let g: Gov = { ...startGov(), level: 100 }; g = run(g, Array(6).fill(84), 80); expect(g.level).toBe(75); expect(g.eased).toBe(true);
    g = run(g, Array(12).fill(84), 80); expect(g.level).toBeLessThan(75);
  });
  test("a fast rise near the ceiling eases off before it is reached", () => { const s: Gov = { ...startGov(), level: 100, sinceChange: 20 }; const o = stepGov({ ...s, prevTemp: 70 }, 76, 80, 2); expect(o.action.tag).toBe("set"); });
  test("never goes below 25 percent", () => { const g = run({ ...startGov(), level: 25 }, Array(50).fill(95), 80); expect(g.level).toBe(25); });
  test("raises the load again once cool", () => { let g: Gov = { ...startGov(), level: 25 }; g = run(g, Array(30).fill(60), 80); expect(g.level).toBeGreaterThan(25); });
  test("after a power loss the next run starts lower", () => { expect(capAfterCrash(100)).toBe(75); expect(capAfterCrash(50)).toBe(25); expect(capAfterCrash(25)).toBe(25); });
  test("average level is time weighted", () => { expect(averageLevel({ 25: 0, 50: 10, 75: 0, 100: 10 })).toBe(75); });
  test("duty-cycle wobble of a few degrees does not hold the load at 25% when the chip is far under the limit (NUC 2026-12-20: stuck for 3 hours)", () => {
    const wobble = Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? 64 : 68) + (i % 3));   // ticks 2 s apart, no net rise
    expect(run(startGov(100, 25), wobble, 85).level).toBe(100);
  });
  test("a real, steady rise still blocks ramp-up", () => {
    const rising = Array.from({ length: 30 }, (_, i) => 62 + i * 0.6);   // +3.6 C per 12 s, still under soft-8
    expect(run(startGov(100, 25), rising.slice(0, 12), 85).level).toBeLessThan(100);
  });
});

import { isJunkSerial } from "../src/collect/inventory.ts";
import { describe as d2, expect as e2, test as t2 } from "bun:test";
d2("heat and identity", () => {
  t2("far over the comfort limit cuts two steps at once", () => {
    const s: Gov = { ...startGov(), level: 100, sinceChange: 20 };
    e2(stepGov(s, 96, 90, 2).state.level).toBe(50);
  });
  t2("BIOS placeholder serials are not serials", () => {
    e2(isJunkSerial("To Be Filled By O.E.M.")).toBe(true);
    e2(isJunkSerial("Default string")).toBe(true);
    e2(isJunkSerial("G6BE84600D8K")).toBe(false);
  });
});
