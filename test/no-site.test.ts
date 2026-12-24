// device-ops is generic: it names no site, no domain and no other product of the people who made it.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = new URL("../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/u, "$1");
// "agora" is the build-input checkout release.yml places in the workspace; it is not shipped.
const skip = new Set(["node_modules", ".git", "agora", "docs", ".specify", "specs", "bun.lock"]);
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { if (skip.has(n)) return []; const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.(ts|sh|md|cfg|json|yml|example)$/u.test(n) ? [p] : []; });
// release.yml builds device-pgdbp from a library of another repository until that library is published (listed below); nothing else may name it.
const allowed = new Set(["model/decisions.ts", ".github/workflows/release.yml", "model/specs/spec030.ts", "model/specs/spec031.ts", "model/readme.ts", "README.md", "test/no-site.test.ts"]);

test("no shipped file names a site, a domain or its other products", () => {
  const found = files(root).map((f) => f.slice(root.length).replaceAll("\\", "/")).filter((f) => !allowed.has(f)).filter((f) => /\bfcr\b|fcr_|fcr-|erga\.fyi|\bagora\b/iu.test(readFileSync(join(root, f), "utf8")));
  assert.deepEqual(found, []);
});
