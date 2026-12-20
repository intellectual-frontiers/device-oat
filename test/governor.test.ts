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
});
