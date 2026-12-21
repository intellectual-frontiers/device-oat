/** Every exported decode*, parse* and load* function has a registered property test, and every registered property exists. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { decoders } from "../model/decoders.ts";
import type { DecoderEntry } from "../model/schema.ts";

export const exportedDecoders = (module: string, source: string): readonly string[] =>
  [...source.matchAll(/^export (?:const|function) ((?:decode|parse|load)[A-Z]\w*)/gm)].flatMap((m) => (m[1] === undefined ? [] : [`${module}#${m[1]}`]));

export const propertyIds = (testSource: string): readonly string[] => [...testSource.matchAll(/property\("(prop-[\w-]+)"/g)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]));

export const decoderProblems = (found: readonly string[], testIds: ReadonlySet<string>, registry: readonly DecoderEntry[], exportsOf: (module: string) => string): readonly string[] => {
  const out: string[] = [];
  const reg = new Set(registry.map((d) => `${d.module}#${d.name}`));
  for (const f of found) if (!reg.has(f)) out.push(`${f} has no registered property test`);
  for (const d of registry) {
    if (!new RegExp(`export (?:const|function) ${d.name}\\b`).test(exportsOf(d.module))) out.push(`${d.module}#${d.name} is registered but not exported`);
    for (const p of d.properties) if (!testIds.has(p.id)) out.push(`${d.name}: property ${p.id} is registered but no test runs it`);
  }
  return out;
};

const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

if (import.meta.main) {
  const found = walk("src").filter((p) => p.endsWith(".ts")).flatMap((p) => exportedDecoders(p, readFileSync(p, "utf8")));
  const ids = new Set(walk("test").filter((p) => p.endsWith(".test.ts")).flatMap((p) => propertyIds(readFileSync(p, "utf8"))));
  const bad = decoderProblems(found, ids, decoders, (m) => readFileSync(m, "utf8"));
  for (const b of bad) console.error(`decoders: ${b}`);
  console.log(`decoders: ${decoders.length} registered, ${found.length} found in src, ${ids.size} properties run`);
  process.exit(bad.length === 0 ? 0 : 1);
}
