/** Makes an OFFLINE release folder (for tests and sites without GitHub): bun tools/release.ts <binary> <version> <out-dir> [notes]. Real releases are made by GitHub itself (assets with sha256 digests). */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildReleaseJson } from "../src/update/manifest.ts";

const [binary, version, out, notes = ""] = process.argv.slice(2);
if (binary === undefined || version === undefined || out === undefined) { console.error("usage: bun tools/release.ts <binary> <version> <out-dir> [notes]"); process.exit(2); }
mkdirSync(out, { recursive: true });
copyFileSync(binary, join(out, `device-ops-${version}-linux-x64`));
writeFileSync(join(out, "release.json"), buildReleaseJson(new Uint8Array(readFileSync(binary)), version, notes));
console.log(`release ${version} in ${out}: device-ops-${version}-linux-x64, release.json`);
