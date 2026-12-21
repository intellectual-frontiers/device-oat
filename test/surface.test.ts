import { describe, expect, test } from "bun:test";
import { libraries } from "../model/libraries.ts";
import { digestOf, surfaceProblems } from "../tools/surface.ts";

const lib = { name: "x", paths: ["src/x/"] } as const;

describe("surface digest", () => {
  test("only the library's files count, in any order", () => {
    const a = new Map([["src/x/b.d.ts", "B"], ["src/x/a.d.ts", "A"], ["src/y/z.d.ts", "Z"]]);
    const b = new Map([["src/y/z.d.ts", "different"], ["src/x/a.d.ts", "A"], ["src/x/b.d.ts", "B"]]);
    expect(digestOf(lib, a)).toBe(digestOf(lib, b));
  });
  test("a changed declaration changes the digest", () => {
    expect(digestOf(lib, new Map([["src/x/a.d.ts", "A"]]))).not.toBe(digestOf(lib, new Map([["src/x/a.d.ts", "A2"]])));
  });
  test("a single-file library matches its .d.ts", () => {
    expect(digestOf({ name: "s", paths: ["model/schema.ts"] }, new Map([["model/schema.d.ts", "S"]]))).not.toBe("empty");
  });
});

describe("surface records", () => {
  const ids = new Set(["dec-1", "dec-2"]);
  const now = new Map(libraries.map((l) => [l.name, "d2"] as const));
  const rec = (library: string, digest: string, decision: `dec-${number}`) => ({ library, digest, decision });
  const all = (digest: string, decision: `dec-${number}`) => libraries.map((l) => rec(l.name, digest, decision));

  test("matching records pass", () => {
    expect(surfaceProblems(now, all("d2", "dec-1"), ids)).toEqual([]);
  });
  test("a changed surface without a new record is named", () => {
    expect(surfaceProblems(now, all("d1", "dec-1"), ids)).toHaveLength(libraries.length);
  });
  test("a new digest reusing an old decision is refused", () => {
    const records = [...all("d1", "dec-1"), ...all("d2", "dec-1")];
    expect(surfaceProblems(now, records, ids).every((p) => p.includes("cited by two records"))).toBe(true);
  });
  test("a new digest with a new decision passes", () => {
    expect(surfaceProblems(now, [...all("d1", "dec-1"), ...all("d2", "dec-2")], ids)).toEqual([]);
  });
  test("an unknown decision is refused", () => {
    expect(surfaceProblems(now, all("d2", "dec-9"), ids)).toHaveLength(libraries.length);
  });
});
