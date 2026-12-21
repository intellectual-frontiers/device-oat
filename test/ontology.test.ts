import { describe, expect, test } from "bun:test";
import { definitionOf, exportedTypes, ontologyProblems, variantsOf, type World } from "../tools/ontology.ts";
import type { Concept, Relation } from "../model/schema.ts";

const SRC = `export type Shape =
  | { readonly tag: "circle"; readonly r: number }
  | { readonly tag: "square"; readonly side: number };
export type Color = "red" | "green";
export interface Box { readonly shape: Shape; readonly color?: Color }
export type Id = string & { readonly brand: "Id" };
`;
const concept = (id: string, type: string, variants: readonly string[] | null): Concept => ({ id: `concept-${id}`, name: id, definition: "d", source: "s", code: { module: "m.ts", type }, variants, requirements: [], decisions: [] });
const world: World = { read: () => SRC, requirementIds: new Set(["001-FR-001"]), decisionIds: new Set(["dec-1"]) };
const base = [concept("shape", "Shape", ["circle", "square"]), concept("color", "Color", ["red", "green"]), concept("box", "Box", null), concept("id", "Id", null)];
const rel = (id: string, f: string, t: string, codeField: string | null): Relation => ({ id: `rel-${id}`, from: `concept-${f}`, kind: "has-one", to: `concept-${t}`, words: "w", codeField });

describe("code readers", () => {
  test("definitions and cases are read", () => {
    expect(variantsOf(definitionOf(SRC, "Shape") ?? "")).toEqual(["circle", "square"]);
    expect(variantsOf(definitionOf(SRC, "Color") ?? "")).toEqual(["red", "green"]);
    expect(definitionOf(SRC, "Box")).toContain("readonly color?: Color");
    expect(definitionOf(SRC, "Missing")).toBeNull();
    expect(exportedTypes(SRC)).toEqual(["Shape", "Color", "Box", "Id"]);
  });
});

describe("ontology against code", () => {
  const cov = [{ module: "m.ts", unmodelled: [] }];
  test("an agreeing ontology passes", () => expect(ontologyProblems(base, [rel("a", "box", "shape", "shape"), rel("b", "box", "color", "color")], cov, world)).toEqual([]));
  test("a case missing from the ontology is named", () => expect(ontologyProblems([concept("shape", "Shape", ["circle"]), ...base.slice(1)], [], cov, world)[0]).toContain("square"));
  test("a relation to a property that does not exist is named", () => expect(ontologyProblems(base, [rel("a", "box", "shape", "nope")], cov, world)[0]).toContain("no property nope"));
  test("a concept whose type is gone is named", () => expect(ontologyProblems([...base, concept("ghost", "Ghost", null)], [], cov, world)[0]).toContain("does not export Ghost"));
  test("an exported type nobody modelled is named, and the baseline may only shrink", () => {
    expect(ontologyProblems(base.slice(0, 3), [], cov, world)[0]).toContain("exported type Id");
    expect(ontologyProblems(base, [], [{ module: "m.ts", unmodelled: ["Id"] }], world)[0]).toContain("remove it");
  });
  test("unknown requirements, decisions and concepts are named", () => {
    expect(ontologyProblems([{ ...concept("shape", "Shape", ["circle", "square"]), requirements: ["999-R1"], decisions: ["dec-9"] }], [rel("a", "shape", "zzz", null)], [], world)).toHaveLength(3);
  });
});
