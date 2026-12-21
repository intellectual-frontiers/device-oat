import { describe, expect, test } from "bun:test";
import { MARKER, lensProblems, renderDecisions, renderBlocks, renderLens, renderReadme, renderRoadmap, renderSpec } from "../tools/lenses.ts";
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
  test("an unlisted generated file is named", () => expect(lensProblems(rebuilt, same, ["docs/other.md"])[0]).toContain("not in model/lenses.ts"));
  test("a hand-written spec is named", () => expect(lensProblems(rebuilt, same, [], ["specs/021-x/spec.md"])[0]).toContain("typed data in model/specs"));
  test("the decisions lens states every decision", () => expect(renderDecisions().match(/^## dec-/gm)?.length).toBeGreaterThan(5));
  test("a spec renders its owner's words, blocks and requirement labels", () => {
    const md = renderSpec({ number: "099", slug: "x", title: "T", ownersWords: [{ date: "2026-12-21", words: "w" }], blocks: [{ kind: "numbered", items: ["a", "b"] }, { kind: "bullets", items: ["c"] }], requirements: { "099-FR-001": { text: "t" } } });
    expect(md).toContain('Owner (2026-12-21): "w"');
    expect(md).toContain("1. a\n2. b");
    expect(md).toContain("- FR-001: t");
  });
});

describe("README and roadmap lenses", () => {
  test("the README renders typed blocks and carries the marker", () => {
    expect(renderBlocks([{ kind: "heading", level: 2, text: "H" }, { kind: "table", header: ["a", "b"], rows: [["1", "2"]] }, { kind: "code", lang: "sh", text: "x" }])).toBe("## H\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```sh\nx\n```\n");
    expect(renderReadme().startsWith("<!-- GENERATED")).toBe(true);
  });
  test("the roadmap names the open checks of the model", () => expect(renderRoadmap()).toContain("exhaustive"));
});
