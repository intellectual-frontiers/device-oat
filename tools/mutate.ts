/** Mutation testing: breaks the code on purpose, one token at a time, and fails where the tests do not notice. Periodic; not part of `bun run check`. */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "../src/runtime/port.ts";
import { mutationTargets, survivors } from "../model/mutation.ts";

export interface Mutant { readonly start: number; readonly end: number; readonly replacement: string; readonly operator: string; readonly line: number }

const SWAPS: Readonly<Record<string, string>> = { "===": "!==", "!==": "===", "<=": "<", ">=": ">", "&&": "||", "||": "&&", true: "false", false: "true" };
const PUNCT_BEFORE_REGEX = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);

/** Pure: every mutant of a TypeScript source, skipping comments, strings, templates and regular expressions. */
export const mutants = (src: string): readonly Mutant[] => {
  const out: Mutant[] = [];
  let i = 0, line = 1, prev = "";
  const add = (start: number, end: number, replacement: string, operator: string) => out.push({ start, end, replacement, operator, line });
  const skipString = (q: string) => { i++; while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; if (src[i] === "\n") line++; i++; } i++; };
  const skipTemplate = () => {
    i++;
    while (i < src.length && src[i] !== "`") {
      if (src[i] === "\\") i += 2;
      else if (src[i] === "$" && src[i + 1] === "{") { i += 2; let depth = 1; while (i < src.length && depth > 0) { if (src[i] === "{") depth++; else if (src[i] === "}") depth--; else if (src[i] === "`") { skipTemplate(); continue; } else if (src[i] === "\n") line++; i++; } }
      else { if (src[i] === "\n") line++; i++; }
    }
    i++;
  };
  while (i < src.length) {
    const c = src[i] ?? "";
    const two = src.slice(i, i + 2), three = src.slice(i, i + 3);
    if (c === "\n") { line++; i++; continue; }
    if (two === "//") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (two === "/*") { const e = src.indexOf("*/", i + 2); const stop = e < 0 ? src.length : e + 2; for (let j = i; j < stop; j++) if (src[j] === "\n") line++; i = stop; continue; }
    if (c === '"' || c === "'") { skipString(c); prev = "x"; continue; }
    if (c === "`") { skipTemplate(); prev = "x"; continue; }
    if (c === "/" && (prev === "" || PUNCT_BEFORE_REGEX.has(prev))) {
      i++; let cls = false;
      while (i < src.length && (src[i] !== "/" || cls) && src[i] !== "\n") { if (src[i] === "\\") i++; else if (src[i] === "[") cls = true; else if (src[i] === "]") cls = false; i++; }
      i++; while (/[a-z]/.test(src[i] ?? "")) i++;
      prev = "x"; continue;
    }
    if (three === "===" || three === "!==") { add(i, i + 3, SWAPS[three] ?? "", three); i += 3; prev = "="; continue; }
    if (two === "&&" || two === "||") { add(i, i + 2, SWAPS[two] ?? "", two); i += 2; prev = "&"; continue; }
    if (two === "<=" || two === ">=") { add(i, i + 2, SWAPS[two] ?? "", two); i += 2; prev = "="; continue; }
    if ((c === "<" || c === ">") && src[i - 1] === " " && src[i + 1] === " ") { add(i, i + 1, c === "<" ? "<=" : ">=", c); i++; prev = c; continue; }
    if ((c === "+" || c === "-") && src[i - 1] === " " && src[i + 1] === " ") { add(i, i + 1, c === "+" ? "-" : "+", c); i++; prev = c; continue; }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i; while (/[\w$]/.test(src[j] ?? "")) j++;
      const word = src.slice(i, j);
      if (word === "true" || word === "false") add(i, j, SWAPS[word] ?? "", word);
      i = j; prev = "x"; continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i; while (/[0-9.]/.test(src[j] ?? "")) j++;
      const text = src.slice(i, j);
      if (/^\d+$/.test(text) && src[j] !== "n") add(i, j, String(Number(text) + 1), "number");
      i = j; prev = "x"; continue;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
};

export const apply = (src: string, m: Mutant): string => src.slice(0, m.start) + m.replacement + src.slice(m.end);

/** Stable name of a mutant: file, hash of its source line, operator and position among the line's mutants of that operator. */
export const survivorId = (file: string, src: string, all: readonly Mutant[], m: Mutant): string => {
  const lines = src.split("\n");
  const text = (lines[m.line - 1] ?? "").trim();
  const nth = all.filter((x) => x.line === m.line && x.operator === m.operator && x.start < m.start).length;
  return `${file}#${createHash("sha1").update(text).digest("hex").slice(0, 8)}:${m.operator}:${nth}`;
};

export const mutationProblems = (found: readonly string[], baseline: readonly string[]): readonly string[] => {
  const base = new Set(baseline), now = new Set(found);
  return [
    ...found.filter((s) => !base.has(s)).map((s) => `new survivor (tests did not notice): ${s}`),
    ...baseline.filter((s) => !now.has(s)).map((s) => `baseline survivor is now killed or gone, remove it: ${s}`),
  ];
};

const main = async (): Promise<number> => {
  const only = process.argv.find((a) => a.startsWith("--file="))?.slice(7);
  const print = process.argv.includes("--print");
  const work = mkdtempSync(join(tmpdir(), "dops-mutate-"));
  try {
    for (const d of ["src", "test", "model", "tools"]) cpSync(d, join(work, d), { recursive: true });
    for (const f of ["package.json", "tsconfig.json", "bunfig.toml"]) if (existsSync(f)) cpSync(f, join(work, f));
    symlinkSync(join(process.cwd(), "node_modules"), join(work, "node_modules"));
    const found: string[] = [];
    let total = 0, killed = 0;
    for (const t of mutationTargets) {
      if (only !== undefined && t.file !== only) continue;
      const original = readFileSync(t.file, "utf8");
      const all = mutants(original);
      let k = 0;
      for (const m of all) {
        total++;
        writeFileSync(join(work, t.file), apply(original, m));
        const r = await $`cd ${work} && timeout 60 bun test ${t.tests}`.quiet().nothrow();
        if (r.exitCode === 0) found.push(survivorId(t.file, original, all, m)); else { killed++; k++; }
      }
      writeFileSync(join(work, t.file), original);
      console.log(`mutate: ${t.file}: ${k} of ${all.length} killed`);
    }
    const unique = [...new Set(found)];
    console.log(`mutate: ${killed} of ${total} mutants killed (${total === 0 ? 0 : Math.round((100 * killed) / total)}%), ${unique.length} survivors`);
    if (print) { for (const s of unique) console.log(`  "${s}",`); return 0; }
    const bad = only === undefined ? mutationProblems(unique, survivors) : [];
    for (const b of bad) console.error(`mutate: ${b}`);
    return bad.length === 0 ? 0 : 1;
  } finally { rmSync(work, { recursive: true, force: true }); }
};

if (import.meta.main) process.exit(await main());
