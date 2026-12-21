/** The language and runtime lint (articles art-language and art-runtime): no any, no `as` assertion, no non-null assertion, no ts directive, no Bun API outside the runtime port. Existing violations are a shrink-only baseline in model/lint.ts. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { baseline } from "../model/lint.ts";
import type { LintBaseline, LintRule } from "../model/schema.ts";

export const PORT = "src/runtime/port.ts";

/** Code with comments, string contents, template text and regular expressions blanked (positions and newlines kept), plus the comment text. */
export const strip = (src: string): { readonly code: string; readonly comments: string } => {
  const code = src.split("");
  let comments = "";
  const blank = (from: number, to: number) => { for (let j = from; j < to && j < code.length; j++) if (code[j] !== "\n") code[j] = " "; };
  let i = 0, prev = "";
  const REGEX_AFTER = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
  const template = (): void => {
    const start = ++i;
    let segStart = start;
    while (i < src.length && src[i] !== "`") {
      if (src[i] === "\\") { i += 2; continue; }
      if (src[i] === "$" && src[i + 1] === "{") {
        blank(segStart, i);
        i += 2; let depth = 1;
        while (i < src.length && depth > 0) {
          const c = src[i];
          if (c === "{") depth++; else if (c === "}") depth--;
          else if (c === "`") { template(); continue; }
          else if (c === '"' || c === "'") { const q = c; const s = i++; while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; i++; } blank(s + 1, i); }
          i++;
        }
        segStart = i;
        continue;
      }
      i++;
    }
    blank(segStart, i); i++;
  };
  while (i < src.length) {
    const c = src[i] ?? "", two = src.slice(i, i + 2);
    if (two === "//") { const s = i; while (i < src.length && src[i] !== "\n") i++; comments += `${src.slice(s, i)}\n`; blank(s, i); continue; }
    if (two === "/*") { const e = src.indexOf("*/", i + 2); const stop = e < 0 ? src.length : e + 2; comments += `${src.slice(i, stop)}\n`; blank(i, stop); i = stop; continue; }
    if (c === '"' || c === "'") { const s = ++i; while (i < src.length && src[i] !== c && src[i] !== "\n") { if (src[i] === "\\") i++; i++; } blank(s, i); i++; prev = "x"; continue; }
    if (c === "`") { template(); prev = "x"; continue; }
    if (c === "/" && REGEX_AFTER.has(prev)) {
      const s = ++i; let cls = false;
      while (i < src.length && (src[i] !== "/" || cls) && src[i] !== "\n") { if (src[i] === "\\") i++; else if (src[i] === "[") cls = true; else if (src[i] === "]") cls = false; i++; }
      blank(s, i); i++; while (/[a-z]/.test(src[i] ?? "")) i++;
      prev = "x"; continue;
    }
    if (!/\s/.test(c)) prev = /[\w$)\]]/.test(c) ? "x" : c;
    i++;
  }
  return { code: code.join(""), comments };
};

const lastNonSpace = (code: string, at: number): string => { let j = at - 1; while (j >= 0 && /\s/.test(code[j] ?? "")) j--; return code[j] ?? ""; };
const wordBefore = (code: string, at: number): string => { let j = at - 1; while (j >= 0 && /\s/.test(code[j] ?? "")) j--; const e = j + 1; while (j >= 0 && /[\w$]/.test(code[j] ?? "")) j--; return code.slice(j + 1, e); };

/** Whether an `as` at this position is an import/export alias rather than a type assertion. */
const inModuleClause = (code: string, at: number): boolean => {
  const re = /(^|[;\n}])\s*(?:import|export)\s+(?:type\s+)?(?:\{|\*|[\w$]+\s+from|[\w$]+\s*,)/gm;
  let last: RegExpExecArray | null = null;
  for (let m = re.exec(code); m !== null && m.index < at; m = re.exec(code)) last = m;
  if (last === null) return false;
  const between = code.slice(last.index + last[0].length, at);
  return !/;|\bfrom\b/.test(between);
};

export const violations = (src: string, file: string): Readonly<Record<LintRule, number>> => {
  const { code, comments } = strip(src);
  const count: Record<LintRule, number> = { any: 0, assertion: 0, "non-null": 0, "ts-directive": 0, "bun-api": 0 };
  count["ts-directive"] = (comments.match(/@ts-(?:ignore|expect-error|nocheck)/g) ?? []).length;
  for (const m of code.matchAll(/(?<![\w$.])any(?![\w$(])/g)) {
    const p = lastNonSpace(code, m.index), w = wordBefore(code, m.index);
    if (":<,|&=(".includes(p) || ["as", "extends", "satisfies", "keyof", "typeof"].includes(w)) count.any++;
  }
  for (const m of code.matchAll(/(?<![\w$.])as(?![\w$])/g)) {
    const next = /^\s*([\w$]+)/.exec(code.slice(m.index + 2))?.[1] ?? "";
    const p = lastNonSpace(code, m.index);
    if (next === "const" || !/[\w$)\]}]/.test(p) || inModuleClause(code, m.index)) continue;
    count.assertion++;
  }
  count["non-null"] = (code.match(/(?<=[\w$)\]])!(?!=)/g) ?? []).length;
  if (file !== PORT) {
    count["bun-api"] = (code.match(/(?<![\w$.])Bun(?![\w$])/g) ?? []).length;
    for (const m of src.matchAll(/^\s*(?:import|export)[^;\n]*\bfrom\s+["']bun(?::(\w+))?["']/gm)) if (m[1] !== "test") count["bun-api"]++;
  }
  return count;
};

export const lintProblems = (found: ReadonlyMap<string, Readonly<Record<LintRule, number>>>, base: readonly LintBaseline[]): readonly string[] => {
  const out: string[] = [];
  const allowed = new Map(base.map((b) => [`${b.file}|${b.rule}`, b.count] as const));
  const rules: readonly LintRule[] = ["any", "assertion", "non-null", "ts-directive", "bun-api"];
  for (const [file, counts] of found) for (const rule of rules) {
    const n = counts[rule], ok = allowed.get(`${file}|${rule}`) ?? 0;
    if (n > ok) out.push(`${file}: ${n} ${rule} violation${n === 1 ? "" : "s"}, ${ok} allowed by the baseline`);
    else if (n < ok) out.push(`${file}: ${rule} fell from ${ok} to ${n}; lower the baseline in model/lint.ts`);
  }
  for (const b of base) if (!found.has(b.file)) out.push(`${b.file}: in the baseline but not scanned or gone; remove it`);
  return out;
};

const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
export const scanned = (): string[] => ["src", "tools", "test", "model"].flatMap((d) => walk(d)).filter((p) => p.endsWith(".ts"));

if (import.meta.main) {
  const found = new Map(scanned().map((f) => [f, violations(readFileSync(f, "utf8"), f)] as const));
  if (process.argv[2] === "print") {
    for (const [f, c] of found) for (const [rule, n] of Object.entries(c)) if (n > 0) console.log(`  { file: "${f}", rule: "${rule}", count: ${n} },`);
    process.exit(0);
  }
  const bad = lintProblems(found, baseline);
  for (const b of bad) console.error(`lint: ${b}`);
  const total = [...found.values()].reduce((s, c) => s + c.any + c.assertion + c["non-null"] + c["ts-directive"] + c["bun-api"], 0);
  console.log(`lint: ${found.size} files, ${total} baselined violations, ${bad.length === 0 ? "no new ones" : `${bad.length} problems`}`);
  process.exit(bad.length === 0 ? 0 : 1);
}
