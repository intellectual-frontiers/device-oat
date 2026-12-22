/** Makes a signed release: bun tools/release.ts <binary> <version> <private-key> <out-dir> [notes] [minVersion]. The private key is only ever read here, offline, by the owner. */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { buildManifest, NAMESPACE } from "../src/update/manifest.ts";

const [binary, version, key, out, notes = "", minVersion = ""] = process.argv.slice(2);
if (binary === undefined || version === undefined || key === undefined || out === undefined) { console.error("usage: bun tools/release.ts <binary> <version> <private-key> <out-dir> [notes] [minVersion]"); process.exit(2); }
mkdirSync(out, { recursive: true });
const m = buildManifest(new Uint8Array(readFileSync(binary)), version, minVersion === "" ? null : minVersion, notes);
copyFileSync(binary, join(out, m.asset)); writeFileSync(join(out, "manifest.json"), `${JSON.stringify(m, null, 2)}\n`);
const r = spawnSync("ssh-keygen", ["-Y", "sign", "-f", key, "-n", NAMESPACE, join(out, "manifest.json")], { stdio: "inherit" });
if (r.status !== 0) process.exit(1);
console.log(`signed release ${version} in ${out}: ${m.asset}, manifest.json, manifest.json.sig`);
