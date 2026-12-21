import { describe, expect, test } from "bun:test";
import { decoderProblems, exportedDecoders, propertyIds } from "../tools/decoders.ts";

const reg = [{ name: "parseX", module: "src/x.ts", properties: [{ id: "prop-x", kind: "total" }] }] as const;
const src = "export const parseX = () => 1;\nexport const other = 2;\nexport function loadY() {}\n";

describe("decoder registry", () => {
  test("finds decode, parse and load exports only", () => expect(exportedDecoders("src/x.ts", src)).toEqual(["src/x.ts#parseX", "src/x.ts#loadY"]));
  test("finds property ids", () => expect(propertyIds('await property("prop-a", x);\n property("prop-b-c", y)')).toEqual(["prop-a", "prop-b-c"]));
  test("a consistent registry passes", () => expect(decoderProblems(["src/x.ts#parseX"], new Set(["prop-x"]), reg, () => src)).toEqual([]));
  test("an unregistered decoder fails", () => expect(decoderProblems(["src/x.ts#parseX", "src/x.ts#loadY"], new Set(["prop-x"]), reg, () => src)[0]).toContain("loadY has no registered"));
  test("a registered property that no test runs fails", () => expect(decoderProblems(["src/x.ts#parseX"], new Set(), reg, () => src)[0]).toContain("no test runs it"));
  test("a registered but missing export fails", () => expect(decoderProblems([], new Set(["prop-x"]), reg, () => "")[0]).toContain("not exported"));
});
