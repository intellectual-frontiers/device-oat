import { describe, expect, test } from "bun:test";
import { bindProblems, citations, specIds } from "../tools/bind.ts";

const reqs = [{ id: "001-FR-001", status: "active" }, { id: "001-FR-002", status: "retired" }, { id: "010-R1", status: "active" }] as const;
const base = { specIds: new Set(["001-FR-001", "001-FR-002", "010-R1"]), cited: new Map<string, readonly string[]>(), requirements: reqs, unbound: ["001-FR-001", "010-R1"] };

describe("spec ids and citations", () => {
  test("both spec styles are read", () => {
    expect(specIds("010", "- R1. a\n- **FR-002**: b\n- not one\n")).toEqual(["010-R1", "010-FR-002"]);
  });
  test("citations are read from line comments, several per tag", () => {
    expect(citations("// @satisfies 001-FR-001, 010-R1\ncode\n// @satisfies 010-R2")).toEqual(["001-FR-001", "010-R1", "010-R2"]);
  });
});

describe("binding problems", () => {
  test("a consistent set passes", () => expect(bindProblems(base)).toEqual([]));
  test("code citing an unknown requirement fails", () => expect(bindProblems({ ...base, cited: new Map([["999-R1", ["a.ts"]]]) })[0]).toContain("unknown"));
  test("code citing a retired requirement fails", () => expect(bindProblems({ ...base, cited: new Map([["001-FR-002", ["a.ts"]]]) })[0]).toContain("retired"));
  test("an active requirement with no code and no baseline entry fails", () => expect(bindProblems({ ...base, unbound: ["001-FR-001"] })[0]).toContain("010-R1"));
  test("a baseline entry that is now bound must be removed", () => expect(bindProblems({ ...base, cited: new Map([["010-R1", ["a.ts"]]]) })[0]).toContain("remove it"));
  test("a spec id missing from the model fails", () => expect(bindProblems({ ...base, specIds: new Set([...base.specIds, "002-FR-001"]) })[0]).toContain("not in model"));
  test("an active model id missing from the specs fails", () => expect(bindProblems({ ...base, specIds: new Set(["001-FR-001"]) })[0]).toContain("not in any spec"));
});
