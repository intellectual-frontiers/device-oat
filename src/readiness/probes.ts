/**
 * Probes that exercise the machine a little on every run (spec 033 FR-012, FR-017): self-baselined canaries (fsync latency, a checksummed block, a memory pattern) and a scrub corpus of files written once and re-read. They run as the account, in its own state folder, at low cost.
 *
 * @module
 */
import { createHash } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./store.ts";

export const PROBE = { fsyncRounds: 12, blockBytes: 1048576, memoryBytes: 8388608, scrubFiles: 16, scrubBytes: 65536, baselineMinReadings: 48, baselineMinDays: 6, baselineFile: "canary-baseline.json", scrubDir: "scrub" } as const;

export interface CanaryReading { readonly fsyncMs: number; readonly checksumOk: boolean; readonly memoryBad: number }
export interface CanaryBaseline { readonly medianMs: number; readonly madMs: number }
export interface ScrubReading { readonly files: number; readonly bad: number }

/** Bytes that are the same on every machine: a small xorshift stream from a seed, so a block can be checked without having kept it. */
export const stream = (seed: number, bytes: number): Uint8Array => {
  const out = new Uint8Array(bytes); let x = (seed * 2654435761) >>> 0 || 1;
  for (let i = 0; i < bytes; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; out[i] = x & 255; }
  return out;
};
const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
export const median = (xs: readonly number[]): number => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length === 0 ? 0 : s.length % 2 === 1 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2; };

/** The median and the median absolute deviation of the readings: the machine's own normal. */
export const baselineOf = (ms: readonly number[]): CanaryBaseline => { const med = median(ms); return { medianMs: med, madMs: median(ms.map((x) => Math.abs(x - med))) }; };

/** Runs the three canaries in `dir`: a few fsyncs of a small file, a fixed block written, synced and read back, and a pattern written over a region of memory and checked. */
export const runCanaries = (dir: string): CanaryReading => {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const f = join(dir, "canary.tmp");
  const times: number[] = [];
  for (let i = 0; i < PROBE.fsyncRounds; i++) {
    const fd = openSync(f, "w", 0o600);
    try { const t = performance.now(); writeSync(fd, stream(i, 4096)); fsyncSync(fd); times.push(performance.now() - t); } finally { closeSync(fd); }
  }
  const block = stream(7, PROBE.blockBytes), want = sha(block);
  let checksumOk = false;
  try { const fd = openSync(f, "w", 0o600); try { writeSync(fd, block); fsyncSync(fd); } finally { closeSync(fd); } checksumOk = sha(readFileSync(f)) === want; } catch { checksumOk = false; }
  rmSync(f, { force: true });
  let bad = 0; const mem = new Uint8Array(PROBE.memoryBytes);
  for (const p of [0xaa, 0x55]) { mem.fill(p); for (let i = 0; i < mem.length; i++) if (mem[i] !== p) bad++; }
  return { fsyncMs: Math.round(median(times) * 100) / 100, checksumOk, memoryBad: bad };
};

export const readBaseline = (dir: string): CanaryBaseline | null => {
  try { const j: unknown = JSON.parse(readFileSync(join(dir, PROBE.baselineFile), "utf8")); if (typeof j === "object" && j !== null && "medianMs" in j && "madMs" in j && typeof j.medianMs === "number" && typeof j.madMs === "number") return { medianMs: j.medianMs, madMs: j.madMs }; return null; } catch { return null; }
};
export const writeBaseline = (dir: string, b: CanaryBaseline): void => { writeAtomic(join(dir, PROBE.baselineFile), `${JSON.stringify(b)}\n`); };

/** Writes the corpus once (a file each from a seed, and a manifest of their checksums) and on every later run re-reads it and counts the files that changed or went missing. Reads may be served from the page cache, so this sees a damaged file, not a damaged sector the cache still hides. */
export const scrub = (dir: string): ScrubReading => {
  const base = join(dir, PROBE.scrubDir), manifest = join(base, "MANIFEST.json");
  let want: Record<string, string> | null = null;
  try { const j: unknown = JSON.parse(readFileSync(manifest, "utf8")); if (typeof j === "object" && j !== null) { const m: Record<string, string> = {}; for (const [k, v] of Object.entries(j)) if (typeof v === "string") m[k] = v; want = m; } } catch { want = null; }
  if (want === null) {
    mkdirSync(base, { recursive: true, mode: 0o700 });
    const m: Record<string, string> = {};
    for (let i = 0; i < PROBE.scrubFiles; i++) { const b = stream(1000 + i, PROBE.scrubBytes), name = `f${String(i).padStart(2, "0")}.bin`; writeFileSync(join(base, name), b, { mode: 0o600 }); m[name] = sha(b); }
    for (const n of Object.keys(m)) { const fd = openSync(join(base, n), "r+"); try { fsyncSync(fd); } finally { closeSync(fd); } }
    writeAtomic(manifest, `${JSON.stringify(m)}\n`);
    return { files: PROBE.scrubFiles, bad: 0 };
  }
  let bad = 0; const names = Object.keys(want);
  for (const n of names) { try { if (sha(readFileSync(join(base, n))) !== want[n]) bad++; } catch { bad++; } }
  try { readdirSync(base); } catch { /* counted above */ }
  return { files: names.length, bad };
};
