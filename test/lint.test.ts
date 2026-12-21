import { describe, expect, test } from "bun:test";
import { engineProblems } from "../tools/engines.ts";
import { lintProblems, strip, violations } from "../tools/lint.ts";

const v = (src: string, file = "src/x.ts") => violations(src, file);

describe("lint rules", () => {
  test("any is found as a type, not as text", () => {
    expect(v("let a: any; type T = Array<any>; const s = 'any'; // any\nconst x = foo.any(1);").any).toBe(2);
  });
  test("assertions are found; as const and import aliases are not", () => {
    expect(v("const a = b as string; const c = <T,>(d: unknown) => d as T;").assertion).toBe(2);
    expect(v("const a = [1] as const; import { x as y } from 'z'; export { y as w }; import * as ns from 'q'; export * as e from 'r';").assertion).toBe(0);
    expect(v("import {\n  a as b,\n  c,\n} from 'm';\nconst z = q as number;").assertion).toBe(1);
  });
  test("non-null assertions are found; inequality and negation are not", () => {
    expect(v("const a = m[1]!; const b = c!.d; if (a !== b && !a) {} x != y;")["non-null"]).toBe(2);
  });
  test("ts directives are found in comments only", () => {
    expect(v("// @ts-ignore\nconst a = 1; /* @ts-expect-error */ const s = '@ts-ignore';")["ts-directive"]).toBe(2);
  });
  test("Bun APIs are found outside the port, and bun:test is allowed", () => {
    expect(v('import { $ } from "bun";\nconst f = Bun.file("x");')["bun-api"]).toBe(2);
    expect(v('import { test } from "bun:test";')["bun-api"]).toBe(0);
    expect(v('import { $ } from "bun"; Bun.which("x");', "src/runtime/port.ts")["bun-api"]).toBe(0);
  });
  test("strings, templates and regular expressions are blanked, expressions inside templates are kept", () => {
    expect(v("const t = `a as b ${x as Y} !`; const r = /a!b/; const s = \"x!\";").assertion).toBe(1);
    expect(strip("const a = `${b}`; // zzz").code.includes("zzz")).toBe(false);
  });
});

describe("lint baseline", () => {
  const counts = (n: number) => ({ any: 0, assertion: n, "non-null": 0, "ts-directive": 0, "bun-api": 0 });
  test("equal passes", () => expect(lintProblems(new Map([["a.ts", counts(2)]]), [{ file: "a.ts", rule: "assertion", count: 2 }])).toEqual([]));
  test("a new violation fails", () => expect(lintProblems(new Map([["a.ts", counts(3)]]), [{ file: "a.ts", rule: "assertion", count: 2 }])[0]).toContain("3 assertion"));
  test("a new file starts at zero", () => expect(lintProblems(new Map([["new.ts", counts(1)]]), [])).toHaveLength(1));
  test("a fixed violation must lower the baseline", () => expect(lintProblems(new Map([["a.ts", counts(1)]]), [{ file: "a.ts", rule: "assertion", count: 2 }])[0]).toContain("lower the baseline"));
});

describe("engines", () => {
  const pkg = (bun: string, ts: string) => JSON.stringify({ engines: { bun }, devDependencies: { typescript: ts } });
  const lock = '"typescript": ["typescript@7.1.2", "", {}]';
  test("the stated minimums pass", () => expect(engineProblems(pkg(">=1.5.0", "^7.1.2"), lock)).toEqual([]));
  test("an older Bun, TypeScript or lock fails", () => {
    expect(engineProblems(pkg(">=1.4.0", "^7.1.2"), lock)).toHaveLength(1);
    expect(engineProblems(pkg(">=1.5.0", "^7.0.2"), lock)).toHaveLength(1);
    expect(engineProblems(pkg(">=1.5.0", "^7.1.2"), '"typescript": ["typescript@7.0.9", ""]')).toHaveLength(1);
  });
});
