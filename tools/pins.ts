/** Fails if a pin of model/pins.ts is malformed: `device-oat install` downloads each program by this version and refuses a file whose sha256 differs. */
import { pins } from "../model/pins.ts";

export const pinProblems = (list: typeof pins): readonly string[] => {
  const out: string[] = [];
  const names = new Set<string>();
  for (const p of list) {
    if (names.has(p.name)) out.push(`${p.name}: pinned twice`);
    names.add(p.name);
    if (!/^\d+\.\d+\.\d+$/.test(p.version)) out.push(`${p.name}: ${p.version} is not a version`);
    if (p.sha256 !== null && !/^[0-9a-f]{64}$/.test(p.sha256)) out.push(`${p.name}: the sha256 is not 64 hex digits`);
  }
  return out;
};

if (import.meta.main) {
  const bad = pinProblems(pins);
  for (const b of bad) console.error(`pins: ${b}`);
  console.log(`pins: ${pins.length} pins ${bad.length === 0 ? "are well formed" : "have problems"}`);
  process.exit(bad.length === 0 ? 0 : 1);
}
