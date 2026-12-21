import { describe, expect, test } from "bun:test";
import { ok } from "../src/core/result.ts";
import { run } from "../src/gates/machine.ts";
import { wipeMachine, type WipeEvent, type WipeState } from "../src/gates/wipe.ts";
import { reports } from "../tools/gates.ts";

describe("wipe gate", () => {
  test("every explored chain length holds all invariants", () => {
    for (const r of reports()) expect(r.violations).toEqual([]);
  });
  test("illegal pairs are explored, not skipped", () => {
    const r = run(wipeMachine(3));
    expect(r.illegal).toBeGreaterThan(r.legal);
    expect(r.legal + r.illegal).toBe(r.pairs);
  });
});

/** Each broken copy of the machine must be caught: the check is only worth something if it fails on a bad gate. */
describe("a broken wipe gate is caught", () => {
  const good = wipeMachine(2);
  const broken = (patch: (s: WipeState, e: WipeEvent) => WipeState | null) => ({
    ...good,
    step: (s: WipeState, e: WipeEvent) => { const p = patch(s, e); return p === null ? good.step(s, e) : ok(p); },
  });
  test("erasing without the typed word", () => {
    const r = run(broken((s, e) => (s.kind === "awaiting-erase-word" && e.kind === "typed-other" ? { kind: "erasing", method: 0 } : null)));
    expect(r.violations.some((v) => v.includes("W6") || v.includes("W5"))).toBe(true);
  });
  test("certifying on a non-zero read-back", () => {
    const r = run(broken((s, e) => (s.kind === "verifying" && e.kind === "verified-nonzero" ? { kind: "certified" } : null)));
    expect(r.violations.some((v) => v.includes("W2") || v.includes("W4"))).toBe(true);
  });
  test("repeating the same method forever", () => {
    const r = run(broken((s, e) => (s.kind === "verifying" && e.kind === "verified-nonzero" ? { kind: "erasing", method: s.method } : null)));
    expect(r.violations.length).toBeGreaterThan(0);
  });
  test("a terminal state that accepts an event", () => {
    const r = run(broken((s, e) => (s.kind === "cancelled" && e.kind === "typed-erase" ? { kind: "erasing", method: 0 } : null)));
    expect(r.violations.some((v) => v.includes("terminal state"))).toBe(true);
  });
});
