/** Holds package.json and bun.lock to the runtime and compiler minimums the constitution states (model/runtime.ts). */
import { readFileSync } from "node:fs";
import { minimums } from "../model/runtime.ts";

const parts = (v: string): readonly [number, number, number] | null => {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(v);
  return m === null ? null : [Number(m[1]), Number(m[2]), Number(m[3])];
};
const atLeast = (v: string, min: string): boolean => {
  const a = parts(v), b = parts(min);
  if (a === null || b === null) return false;
  for (let i = 0; i < 3; i++) { const x = a[i] ?? 0, y = b[i] ?? 0; if (x !== y) return x > y; }
  return true;
};

export const engineProblems = (pkgJson: string, lock: string): readonly string[] => {
  const out: string[] = [];
  let pkg: unknown;
  try { pkg = JSON.parse(pkgJson); } catch { return ["package.json is not valid JSON"]; }
  const rec = (u: unknown): Readonly<Record<string, unknown>> => (typeof u === "object" && u !== null ? Object.fromEntries(Object.entries(u)) : {});
  const root = rec(pkg);
  const bun = rec(root["engines"])["bun"];
  if (bun !== `>=${minimums.bun}`) out.push(`engines.bun is ${JSON.stringify(bun)}, the constitution says ">=${minimums.bun}"`);
  const ts = rec(root["devDependencies"])["typescript"];
  if (typeof ts !== "string" || !atLeast(ts, minimums.typescript)) out.push(`devDependencies.typescript is ${JSON.stringify(ts)}, the constitution says ${minimums.typescript} or later`);
  const locked = /"typescript": \["typescript@(\d+\.\d+\.\d+[^"]*)"/.exec(lock)?.[1];
  if (locked === undefined || !atLeast(locked, minimums.typescript)) out.push(`bun.lock locks typescript ${locked ?? "nothing"}, the constitution says ${minimums.typescript} or later`);
  return out;
};

if (import.meta.main) {
  const bad = engineProblems(readFileSync("package.json", "utf8"), readFileSync("bun.lock", "utf8"));
  for (const b of bad) console.error(`engines: ${b}`);
  console.log(`engines: Bun >=${minimums.bun}, TypeScript >=${minimums.typescript}: ${bad.length === 0 ? "held" : "NOT held"}`);
  process.exit(bad.length === 0 ? 0 : 1);
}
