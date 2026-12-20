import { describe, expect, test } from "bun:test";
import { celsius } from "../src/core/brand.ts";
import { defaultTiming, initial, limitsFromTjmax, step, type Reading, type State } from "../src/thermal/policy.ts";

const L = limitsFromTjmax(100); // pause 90, abort 97, resume 78
const rd = (cpu: number, drive: number | null = null): Reading => ({ cpu: celsius(cpu), drive: drive === null ? null : celsius(drive), driveLimit: celsius(70) });
const feed = (readings: readonly Reading[], dt = 2): { state: State; actions: string[] } => {
  let s = initial; const actions: string[] = [];
  for (const r of readings) { const o = step(s, r, L, defaultTiming, dt); s = o.state; if (o.action.tag !== "none") actions.push(o.action.tag); }
  return { state: s, actions };
};
const times = (n: number, r: Reading): Reading[] => Array.from({ length: n }, () => r);

describe("thermal policy", () => {
  test("limits come from Tjmax", () => { expect([Number(L.pause), Number(L.abort), Number(L.resume)]).toEqual([90, 97, 78]); expect(Number(limitsFromTjmax(105).abort)).toBe(102); });
  test("a single spike does nothing", () => expect(feed([rd(60), rd(99), rd(60), rd(60)]).actions).toEqual([]));
  test("10 s above the freeze limit pauses", () => expect(feed(times(6, rd(92))).actions).toEqual(["pause"]));
  test("resumes once 12 C under the freeze limit", () => expect(feed([...times(6, rd(92)), ...times(3, rd(70))]).actions).toEqual(["pause", "resume"]));
  test("30 s at the stop limit aborts", () => expect(feed(times(16, rd(98))).actions).toContain("abort"));
  test("29 s at the stop limit does not", () => expect(feed(times(14, rd(98))).actions).not.toContain("abort"));
  test("a hot drive pauses but never aborts", () => { const r = feed(times(500, rd(50, 75))); expect(r.actions).toEqual(["pause"]); });
  test("frozen too long aborts", () => expect(feed(times(700, rd(85, 75)), 2).actions).toContain("abort"));
});
