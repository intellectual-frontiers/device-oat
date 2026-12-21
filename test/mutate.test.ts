import { describe, expect, test } from "bun:test";
import { apply, mutants, mutationProblems, survivorId } from "../tools/mutate.ts";

const ops = (src: string): string[] => mutants(src).map((m) => m.operator);

describe("mutant generation", () => {
  test("operators, booleans and numbers are found", () => {
    expect(ops("if (a === b && c < 3 || !d) return true;")).toEqual(["===", "&&", "<", "number", "||", "true"]);
  });
  test("comments, strings, templates and regular expressions are never mutated", () => {
    expect(ops('// a === b\n/* x && y */ const s = "a === 1"; const t = `n ${1 === 1 ? "x" : "y"} 2`; const r = /a+1&&/g;')).toEqual([]);
  });
  test("a division is not taken for a regular expression", () => {
    expect(ops("const x = a / 2 + b;")).toContain("number");
  });
  test("a mutant changes exactly its token", () => {
    const src = "const ok = a >= 1;";
    const m = mutants(src).find((x) => x.operator === ">=");
    expect(m === undefined ? "" : apply(src, m)).toBe("const ok = a > 1;");
  });
  test("a mutant's name survives moving it to another line", () => {
    const a = "x\nconst ok = a >= 1;";
    const b = "x\n\n\nconst ok = a >= 1;";
    const ma = mutants(a)[0], mb = mutants(b)[0];
    expect(ma === undefined || mb === undefined ? "" : survivorId("f.ts", a, mutants(a), ma)).toBe(mb === undefined ? "?" : survivorId("f.ts", b, mutants(b), mb));
  });
});

describe("mutation baseline", () => {
  test("new survivors and stale baseline entries are both named", () => {
    const p = mutationProblems(["a", "b"], ["b", "c"]);
    expect(p).toHaveLength(2);
    expect(p[0]).toContain("new survivor");
    expect(p[1]).toContain("remove it");
  });
  test("equal sets pass", () => expect(mutationProblems(["a"], ["a"])).toEqual([]));
});
