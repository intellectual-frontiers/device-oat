import { describe, expect, test } from "bun:test";
import { MARKER, lensProblems, renderDecisions, renderLens } from "../tools/lenses.ts";
import { lenses } from "../model/lenses.ts";

const rebuilt = new Map(lenses.map((l) => [l.path, renderLens(l)] as const));
const same = new Map<string, string | null>(rebuilt);

describe("lenses", () => {
  test("every lens carries the marker", () => { for (const t of rebuilt.values()) expect(t).toContain(MARKER); });
  test("identical files pass", () => expect(lensProblems(rebuilt, same, lenses.map((l) => l.path))).toEqual([]));
  test("a hand edit is named", () => {
    const first = lenses[0]?.path ?? "";
    const w = new Map(same); w.set(first, `${same.get(first) ?? ""}x`);
    expect(lensProblems(rebuilt, w, [])[0]).toContain("edited by hand");
  });
  test("a missing file is named", () => {
    const first = lenses[0]?.path ?? "";
    const w = new Map(same); w.set(first, null);
    expect(lensProblems(rebuilt, w, [])[0]).toContain("missing");
  });
  test("an unlisted generated file is named", () => expect(lensProblems(rebuilt, same, ["README.md"])[0]).toContain("not in model/lenses.ts"));
  test("the decisions lens states every decision", () => expect(renderDecisions().match(/^## dec-/gm)?.length).toBeGreaterThan(5));
});
