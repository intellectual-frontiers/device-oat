import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A stray control character (a bell where "\a" was meant) once broke a path in write-stick.ps1. Scripts a person runs may hold only tab, newline and carriage return. */
const scriptFiles = (dir: string): readonly string[] => readdirSync(dir).filter((f) => /\.(ps1|sh|md)$/.test(f)).map((f) => join(dir, f));

test("scripts a person runs contain no control characters", () => {
  const bad = scriptFiles("deploy").filter((f) => /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(readFileSync(f, "utf8")));
  expect(bad).toEqual([]);
});
