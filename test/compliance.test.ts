import { expect, test } from "bun:test";
import { chainLine, firstBrokenLine } from "../src/compliance/run.ts";
import { baseline, evaluate } from "../src/compliance/controls.ts";

test("rules: an error is unknown, never a pass", () => {
  expect(evaluate({ kind: "equals", value: "no" }, { kind: "value", text: "no\n" })).toBe("pass");
  expect(evaluate({ kind: "equals", value: "no" }, { kind: "error", why: "x" })).toBe("unknown");
  expect(evaluate({ kind: "present" }, { kind: "missing" })).toBe("fail");
  expect(evaluate({ kind: "absent" }, { kind: "missing" })).toBe("pass");
  expect(evaluate({ kind: "at-most", n: 60 }, { kind: "value", text: "12" })).toBe("pass");
  expect(evaluate({ kind: "at-most", n: 0 }, { kind: "value", text: "3" })).toBe("fail");
  expect(evaluate({ kind: "at-most", n: 0 }, { kind: "value", text: "x" })).toBe("unknown");
  expect(evaluate({ kind: "matches", pattern: "^[1-9]" }, { kind: "value", text: "0" })).toBe("fail");
});

test("every baseline check maps to both frameworks and has a remediation", () => {
  const ids = new Set<string>();
  for (const c of baseline) { expect(c.nist80053.length).toBeGreaterThan(0); expect(c.iso27001.length).toBeGreaterThan(0); expect(c.remediation).not.toBe(""); expect(ids.has(c.id)).toBe(false); ids.add(c.id); }
  for (const c of baseline) for (const n of c.nist80053) expect(n).toMatch(/^[A-Z]{2}-\d+$/);
  for (const c of baseline) for (const n of c.iso27001) expect(n).toMatch(/^A\.\d+\.\d+$/);
});

test("the hash chain detects an edited, removed or reordered record", () => {
  const mk = (n: number, prev: string): string => chainLine({ body: "compliance check", severity: "INFO", attributes: { event: "compliance.check", result: "pass", n } }, prev, 1_700_000_000 + n, "h", "b");
  const dig = (l: string): string => { const j = JSON.parse(l); return j.attributes["chain.digest"]; };
  const a = mk(1, "genesis"); const b = mk(2, dig(a)); const c = mk(3, dig(b));
  expect(firstBrokenLine([a, b, c])).toBe(0);
  expect(firstBrokenLine([a, b.replace('"pass"', '"fail"'), c])).toBe(2);
  expect(firstBrokenLine([a, c])).toBe(2);
  expect(firstBrokenLine([b, a, c])).not.toBe(0);
});
