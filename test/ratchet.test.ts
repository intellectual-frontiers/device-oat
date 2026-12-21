import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { requiredFlags } from "../model/compiler.ts";
import { ratchetProblems } from "../tools/ratchet.ts";

const config = (over: Record<string, unknown>): string => {
  const base: Record<string, unknown> = {};
  for (const { flag, value } of requiredFlags) base[flag] = value;
  return JSON.stringify({ compilerOptions: { ...base, ...over } });
};

describe("compiler ratchet", () => {
  test("the repository's tsconfig holds every flag", () => {
    expect(ratchetProblems(readFileSync("tsconfig.json", "utf8"))).toEqual([]);
  });
  test("a loosened flag is named", () => {
    expect(ratchetProblems(config({ strict: false }))).toEqual(["strict must be true, found false"]);
  });
  test("a dropped flag is named", () => {
    expect(ratchetProblems(config({ erasableSyntaxOnly: undefined }))).toEqual(["erasableSyntaxOnly must be true, found nothing"]);
  });
  test("skipLibCheck back on is refused", () => {
    expect(ratchetProblems(config({ skipLibCheck: true }))).toEqual(["skipLibCheck must be false, found true"]);
  });
  test("extends and comments are refused", () => {
    expect(ratchetProblems('{"extends":"./x.json","compilerOptions":{}}')).toHaveLength(1);
    expect(ratchetProblems('{ // c\n}')).toHaveLength(1);
  });
});
