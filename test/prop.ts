/** Property harness: runs a property, replays every kept failing seed first, and keeps any new failing seed in test/seeds.json. */
import { readFileSync, writeFileSync } from "node:fs";
import * as fc from "fast-check";
import { array, num, object, str } from "../src/core/decode.ts";

export interface KeptSeed { readonly property: string; readonly seed: number; readonly path: string }

const seedDecoder = object({ seeds: array(object({ property: str, seed: num, path: str })) });
const FILE = new URL("./seeds.json", import.meta.url).pathname;

export const keptSeeds = (): readonly KeptSeed[] => {
  const r = seedDecoder(JSON.parse(readFileSync(FILE, "utf8")));
  if (r.tag === "err") throw new Error(`test/seeds.json is malformed at ${r.error.path}`);
  return r.value.seeds;
};

const keep = (s: KeptSeed): void => {
  const all = [...keptSeeds().filter((k) => !(k.property === s.property && k.seed === s.seed && k.path === s.path)), s];
  writeFileSync(FILE, `${JSON.stringify({ seeds: all }, null, 2)}\n`);
};

const failure = (e: unknown): { readonly seed: number; readonly path: string; readonly text: string } | null => {
  const text = e instanceof Error ? e.message : String(e);
  const seed = /seed:\s*(-?\d+)/.exec(text)?.[1], path = /path:\s*"([^"]*)"/.exec(text)?.[1];
  return seed === undefined || path === undefined ? null : { seed: Number(seed), path, text };
};

export const property = async <T>(id: string, arb: fc.Arbitrary<T>, holds: (t: T) => boolean, runs = 200): Promise<void> => {
  const p = fc.property(arb, (t) => holds(t));
  for (const k of keptSeeds().filter((x) => x.property === id)) {
    try { await fc.assert(p, { seed: k.seed, path: k.path, endOnFailure: true }); }
    catch (e: unknown) { throw new Error(`${id}: kept failing seed ${k.seed} (${k.path}) still fails: ${e instanceof Error ? e.message : String(e)}`); }
  }
  try { await fc.assert(p, { numRuns: runs }); }
  catch (e: unknown) {
    const f = failure(e);
    if (f !== null) keep({ property: id, seed: f.seed, path: f.path });
    throw new Error(`${id} failed${f === null ? "" : `; seed ${f.seed} kept in test/seeds.json`}\n${e instanceof Error ? e.message : String(e)}`);
  }
};
