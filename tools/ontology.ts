/** Holds the ontology (model/ontology.ts) and the code types it names to each other: concepts exist in code with the same cases, relations are carried by real properties, nothing important is left out. */
import { readFileSync } from "node:fs";
import { concepts, coverage, relations } from "../model/ontology.ts";
import { decisions } from "../model/decisions.ts";
import { requirements } from "../model/requirements.ts";
import type { Concept, Coverage, Relation } from "../model/schema.ts";

/** The text of `export type Name = ...;` or `export interface Name { ... }`, or null when the module does not export it. */
export const definitionOf = (source: string, name: string): string | null => {
  const m = new RegExp(`^export (type|interface) ${name}(?:<[^>]*>)?\\b`, "m").exec(source);
  if (m === null) return null;
  let i = m.index + m[0].length, depth = 0, started = false;
  const isType = m[1] === "type";
  for (; i < source.length; i++) {
    const c = source[i];
    if (c === '"' || c === "'" || c === "`") { const q = c; i++; while (i < source.length && source[i] !== q) { if (source[i] === "\\") i++; i++; } continue; }
    if (c === "/" && source[i + 1] === "/") { while (i < source.length && source[i] !== "\n") i++; continue; }
    if (c === "/" && source[i + 1] === "*") { i = source.indexOf("*/", i + 2) + 1; continue; }
    if (c === "{" || c === "(" || c === "[" || c === "<") { depth++; started = true; }
    else if (c === "}" || c === ")" || c === "]" || c === ">") { if (c === ">" && source[i - 1] === "=") continue; depth--; if (!isType && started && depth === 0) { i++; break; } }
    else if (c === ";" && depth === 0 && isType) break;
    else if (c === "\n" && depth === 0 && isType && started === false && /^\s*(export|const|interface|\/\*\*)/.test(source.slice(i + 1, i + 40))) break;
  }
  return source.slice(m.index, i);
};

/** The cases of a sum type: the tag or kind of each object member, or each string literal member. */
export const variantsOf = (def: string): readonly string[] => {
  const body = def.slice(def.indexOf("=") + 1).replace(/\/\/[^\n]*/g, "");
  const members: string[] = [];
  let depth = 0, cur = "";
  for (const c of body) {
    if (c === "{" || c === "(" || c === "[" || c === "<") depth++;
    if (c === "}" || c === ")" || c === "]" || c === ">") depth--;
    if (c === "|" && depth === 0) { members.push(cur); cur = ""; } else cur += c;
  }
  members.push(cur);
  const out: string[] = [];
  for (const raw of members) {
    const mem = raw.trim().replace(/;$/, "").trim();
    if (mem === "") continue;
    const lit = /^"([^"]+)"$/.exec(mem);
    if (lit?.[1] !== undefined) { out.push(lit[1]); continue; }
    const tag = /\b(?:tag|kind):\s*"([^"]+)"/.exec(mem);
    if (tag?.[1] !== undefined) out.push(tag[1]);
  }
  return out;
};

const hasField = (def: string, field: string): boolean => new RegExp(`(?:^|[\\s{;,])${field}\\??:`).test(def);

export const exportedTypes = (source: string): readonly string[] => [...source.matchAll(/^export (?:type|interface) (\w+)/gm)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]));

export interface World {
  readonly read: (module: string) => string;
  readonly requirementIds: ReadonlySet<string>;
  readonly decisionIds: ReadonlySet<string>;
}

export const ontologyProblems = (cs: readonly Concept[], rs: readonly Relation[], cov: readonly Coverage[], w: World): readonly string[] => {
  const out: string[] = [];
  const ids = new Set<string>();
  for (const c of cs) { if (ids.has(c.id)) out.push(`duplicate concept ${c.id}`); ids.add(c.id); }
  const byId = new Map<string, Concept>(cs.map((c) => [c.id, c]));
  const defs = new Map<string, string>();
  for (const c of cs) {
    if (c.code !== null) {
      let src = "";
      try { src = w.read(c.code.module); } catch { out.push(`${c.id}: module ${c.code.module} does not exist`); continue; }
      const def = definitionOf(src, c.code.type);
      if (def === null) { out.push(`${c.id}: ${c.code.module} does not export ${c.code.type}`); continue; }
      defs.set(c.id, def);
      if (c.variants !== null) {
        const found = [...variantsOf(def)].sort().join(",");
        const stated = [...c.variants].sort().join(",");
        if (found !== stated) out.push(`${c.id}: code ${c.code.type} has cases [${found}] but the ontology says [${stated}]`);
      }
    } else if (c.variants !== null) out.push(`${c.id}: has variants but no code type`);
    for (const r of c.requirements) if (!w.requirementIds.has(r)) out.push(`${c.id}: cites unknown requirement ${r}`);
    for (const d of c.decisions) if (!w.decisionIds.has(d)) out.push(`${c.id}: cites unknown decision ${d}`);
  }
  const rel = new Set<string>();
  for (const r of rs) {
    if (rel.has(r.id)) out.push(`duplicate relation ${r.id}`); rel.add(r.id);
    if (!byId.has(r.from)) out.push(`${r.id}: unknown concept ${r.from}`);
    if (!byId.has(r.to)) out.push(`${r.id}: unknown concept ${r.to}`);
    if (r.codeField !== null) {
      const def = defs.get(r.from);
      if (def === undefined) out.push(`${r.id}: names property ${r.codeField} but ${r.from} has no checked code type`);
      else if (!hasField(def, r.codeField)) out.push(`${r.id}: ${r.from} has no property ${r.codeField} in code`);
    }
  }
  const modelled = new Set(cs.flatMap((c) => (c.code === null ? [] : [`${c.code.module}#${c.code.type}`])));
  for (const cv of cov) {
    let src = "";
    try { src = w.read(cv.module); } catch { out.push(`coverage: module ${cv.module} does not exist`); continue; }
    const exported = exportedTypes(src);
    for (const t of exported) if (!modelled.has(`${cv.module}#${t}`) && !cv.unmodelled.includes(t)) out.push(`${cv.module}: exported type ${t} is neither a concept nor in the unmodelled baseline`);
    for (const t of cv.unmodelled) {
      if (!exported.includes(t)) out.push(`${cv.module}: ${t} is in the unmodelled baseline but is not exported; remove it`);
      else if (modelled.has(`${cv.module}#${t}`)) out.push(`${cv.module}: ${t} is now a concept; remove it from the unmodelled baseline`);
    }
  }
  return out;
};

if (import.meta.main) {
  if (process.argv[2] === "print") {
    const [module, type] = [process.argv[3] ?? "", process.argv[4] ?? ""];
    const def = definitionOf(readFileSync(module, "utf8"), type);
    console.log(JSON.stringify(def === null ? null : variantsOf(def)));
    process.exit(0);
  }
  const bad = ontologyProblems(concepts, relations, coverage, { read: (m) => readFileSync(m, "utf8"), requirementIds: new Set(requirements.map((r) => r.id)), decisionIds: new Set(decisions.map((d) => d.id)) });
  for (const b of bad) console.error(`ontology: ${b}`);
  console.log(`ontology: ${concepts.length} concepts, ${relations.length} relations, ${bad.length === 0 ? "code and ontology agree" : `${bad.length} problems`}`);
  process.exit(bad.length === 0 ? 0 : 1);
}
