/** Digests each library's public declarations (emitted with isolatedDeclarations) and fails if a surface changed without a new decision. */
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "../src/runtime/port.ts";
import { libraries, surfaces } from "../model/libraries.ts";
import { decisions } from "../model/decisions.ts";
import type { Library, SurfaceRecord } from "../model/schema.ts";

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

/** Pure: the digest of a library given the emitted declaration files (path relative to the repository root, contents). */
export const digestOf = (lib: Library, files: ReadonlyMap<string, string>): string => {
  const h = createHash("sha256");
  const wanted = [...files.keys()].filter((f) => lib.paths.some((p) => f === p.replace(/\.ts$/, ".d.ts") || f.startsWith(p))).sort();
  for (const f of wanted) h.update(`${f}\n${files.get(f) ?? ""}\n`);
  return wanted.length === 0 ? "empty" : h.digest("hex");
};

/** Pure: the problems between the recorded surfaces and the current digests. */
export const surfaceProblems = (current: ReadonlyMap<string, string>, records: readonly SurfaceRecord[], decisionIds: ReadonlySet<string>): readonly string[] => {
  const out: string[] = [];
  for (const lib of libraries) {
    const mine = records.filter((r) => r.library === lib.name);
    const cited = mine.map((r) => r.decision);
    for (const d of new Set(cited.filter((x, i) => cited.indexOf(x) !== i))) out.push(`${lib.name}: decision ${d} is cited by two records; a changed surface needs its own decision`);
    for (const r of mine) if (!decisionIds.has(r.decision)) out.push(`${lib.name}: record cites unknown ${r.decision}`);
    const last = mine[mine.length - 1];
    const now = current.get(lib.name) ?? "empty";
    if (last === undefined) out.push(`${lib.name}: no recorded surface (current digest ${now})`);
    else if (last.digest !== now) out.push(`${lib.name}: public declarations changed (recorded ${last.digest.slice(0, 12)}, now ${now.slice(0, 12)}); append a record with a new decision`);
  }
  return out;
};

const emit = async (): Promise<ReadonlyMap<string, string>> => {
  const dir = mkdtempSync(join(tmpdir(), "dops-surface-"));
  try {
    const r = await $`bunx tsc --noEmit false --emitDeclarationOnly --removeComments --outDir ${dir}`.quiet().nothrow();
    if (r.exitCode !== 0) throw new Error(`declaration emit failed:\n${r.stdout.toString()}`);
    const files = new Map<string, string>();
    for (const p of walk(dir)) if (p.endsWith(".d.ts")) files.set(p.slice(dir.length + 1).replaceAll("\\", "/"), readFileSync(p, "utf8"));
    return files;
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

if (import.meta.main) {
  const files = await emit();
  const current = new Map(libraries.map((l) => [l.name, digestOf(l, files)] as const));
  if (process.argv[2] === "print") {
    for (const [name, digest] of current) console.log(`  { library: "${name}", digest: "${digest}", decision: "dec-N" },`);
    process.exit(0);
  }
  const bad = surfaceProblems(current, surfaces, new Set(decisions.map((d) => d.id)));
  for (const b of bad) console.error(`surface: ${b}`);
  console.log(`surface: ${libraries.length} libraries, ${bad.length === 0 ? "surfaces match their records" : "SURFACE CHANGED"}`);
  process.exit(bad.length === 0 ? 0 : 1);
}
