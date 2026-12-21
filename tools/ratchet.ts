/** Fails if tsconfig.json loosens, drops or changes any base compiler flag listed in model/compiler.ts. */
import { readFileSync } from "node:fs";
import { requiredFlags } from "../model/compiler.ts";

const isRecord = (u: unknown): u is Readonly<Record<string, unknown>> => typeof u === "object" && u !== null && !Array.isArray(u);

export const ratchetProblems = (tsconfigText: string): readonly string[] => {
  let parsed: unknown;
  try { parsed = JSON.parse(tsconfigText); } catch (e: unknown) { return [`tsconfig.json is not plain JSON: ${e instanceof Error ? e.message : String(e)}`]; }
  if (!isRecord(parsed)) return ["tsconfig.json is not an object"];
  if ("extends" in parsed) return ["tsconfig.json uses extends; the base flags must be readable in this file"];
  const options = parsed["compilerOptions"];
  if (!isRecord(options)) return ["tsconfig.json has no compilerOptions"];
  const out: string[] = [];
  for (const { flag, value } of requiredFlags) {
    const got = options[flag];
    if (got !== value) out.push(`${flag} must be ${String(value)}, found ${got === undefined ? "nothing" : JSON.stringify(got)}`);
  }
  return out;
};

if (import.meta.main) {
  const bad = ratchetProblems(readFileSync("tsconfig.json", "utf8"));
  for (const b of bad) console.error(`ratchet: ${b}`);
  console.log(`ratchet: ${requiredFlags.length} base compiler flags ${bad.length === 0 ? "held" : "NOT held"}`);
  process.exit(bad.length === 0 ? 0 : 1);
}
