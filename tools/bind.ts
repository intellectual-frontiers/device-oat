/** Specs bind code: code declares `// @satisfies <requirement id>`; a requirement with no code, or code citing an unknown or retired one, fails. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { requirements, unbound } from "../model/requirements.ts";
import type { Requirement } from "../model/schema.ts";

export const specIds = (specNumber: string, markdown: string): readonly string[] =>
  [...markdown.matchAll(/^\s*[-*]\s*\**(FR-\d+|R\d+)\**[.:]/gm)].flatMap((m) => (m[1] === undefined ? [] : [`${specNumber}-${m[1]}`]));

export const citations = (source: string): readonly string[] =>
  [...source.matchAll(/\/\/\s*@satisfies\s+([^\n]+)/g)].flatMap((m) => (m[1] ?? "").split(/[\s,]+/).filter((x) => x !== ""));

export interface Inputs {
  readonly specIds: ReadonlySet<string>;
  readonly cited: ReadonlyMap<string, readonly string[]>; // requirement id -> files citing it
  readonly requirements: readonly Requirement[];
  readonly unbound: readonly string[];
}

export const bindProblems = (i: Inputs): readonly string[] => {
  const out: string[] = [];
  const reg = new Map<string, Requirement["status"]>(i.requirements.map((r) => [r.id, r.status]));
  for (const id of i.specIds) if (!reg.has(id)) out.push(`${id} is in a spec but not in model/requirements.ts`);
  for (const [id, status] of reg) if (status === "active" && !i.specIds.has(id)) out.push(`${id} is active in the model but not in any spec`);
  for (const [id, files] of i.cited) {
    const status = reg.get(id);
    if (status === undefined) out.push(`${files.join(", ")} cites unknown requirement ${id}`);
    else if (status === "retired") out.push(`${files.join(", ")} cites retired requirement ${id}`);
  }
  for (const id of i.unbound) if (i.cited.has(id)) out.push(`${id} is now bound to code; remove it from the unbound baseline`);
  const base = new Set(i.unbound);
  for (const [id, status] of reg) if (status === "active" && !i.cited.has(id) && !base.has(id)) out.push(`${id} has no code that declares it and is not in the baseline`);
  for (const id of i.unbound) if (!reg.has(id)) out.push(`${id} is in the unbound baseline but not in the model`);
  return out;
};

const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

if (import.meta.main) {
  const ids = new Set<string>();
  for (const d of readdirSync("specs")) {
    let md = "";
    try { md = readFileSync(join("specs", d, "spec.md"), "utf8"); } catch { continue; }
    for (const id of specIds(d.split("-")[0] ?? "", md)) ids.add(id);
  }
  const cited = new Map<string, string[]>();
  for (const f of walk("src").filter((p) => p.endsWith(".ts"))) for (const id of citations(readFileSync(f, "utf8"))) cited.set(id, [...(cited.get(id) ?? []), f]);
  const bad = bindProblems({ specIds: ids, cited, requirements, unbound });
  for (const b of bad) console.error(`bind: ${b}`);
  console.log(`bind: ${requirements.length} requirements, ${cited.size} bound to code, ${unbound.length} in the unbound baseline`);
  process.exit(bad.length === 0 ? 0 : 1);
}
