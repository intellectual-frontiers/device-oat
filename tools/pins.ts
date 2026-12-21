/** Fails if image/build.sh pins differ from model/pins.ts. */
import { readFileSync } from "node:fs";
import { pins } from "../model/pins.ts";

const VARS: Readonly<Record<string, { readonly version: string; readonly sha: string | null }>> = {
  "otelcol-contrib": { version: "OTELCOL_VERSION", sha: null },
  osquery: { version: "OSQUERY_VERSION", sha: "OSQUERY_SHA256" },
  "otel-tui": { version: "OTELTUI_VERSION", sha: "OTELTUI_SHA256" },
};

export const pinProblems = (script: string): readonly string[] => {
  const out: string[] = [];
  const dflt = (name: string): string | null => script.match(new RegExp(`${name}:-([^}]+)\\}`))?.[1] ?? null;
  for (const p of pins) {
    const v = VARS[p.name];
    if (v === undefined) { out.push(`${p.name}: no variable known in image/build.sh`); continue; }
    if (dflt(v.version) !== p.version) out.push(`${p.name}: build.sh pins ${dflt(v.version) ?? "nothing"}, the model says ${p.version}`);
    if (v.sha !== null && dflt(v.sha) !== p.sha256) out.push(`${p.name}: build.sh sha256 differs from the model`);
  }
  return out;
};

if (import.meta.main) {
  const bad = pinProblems(readFileSync("image/build.sh", "utf8"));
  for (const b of bad) console.error(`pins: ${b}`);
  console.log(`pins: ${pins.length} pins ${bad.length === 0 ? "match image/build.sh" : "DIFFER from image/build.sh"}`);
  process.exit(bad.length === 0 ? 0 : 1);
}
