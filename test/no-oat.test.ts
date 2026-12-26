import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** The device sense of `oat` (operational acceptance test) is gone: the state is operational readiness (`op-readiness`, tables `op_*`), the rest of the ledger is `device_*`. Owner's own words (`words:` and `ownersWords:` lines) and the decision log are records, not names. */
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return n === "node_modules" ? [] : statSync(p).isDirectory() ? walk(p) : [p]; });
const OLD = /\boat\b|\boat_|device-oat|DEVICE_OAT|device\.oat\.|\bOAT_[A-Z]/;
test("no device-sense oat is left in code, model, schema or deploy", () => {
  const hits: string[] = [];
  for (const d of ["src", "tools", "deploy", "schema", "model", "test"]) for (const f of walk(d)) {
    if (f.endsWith("model/decisions.ts") || f.endsWith("test/no-oat.test.ts")) continue;
    readFileSync(f, "utf8").split("\n").forEach((l, i) => { if (!/\bwords:\s*"|ownersWords:/.test(l) && OLD.test(l)) hits.push(`${f}:${i + 1}`); });
  }
  expect(hits).toEqual([]);
});
