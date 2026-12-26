import { spawnSync } from "node:child_process";
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guardedRun, resolveTool, TOOLS, withSystemPath } from "../src/commands/guard.ts";
import { pathsFor } from "../src/core/paths.ts";
import { startJob } from "../src/run/proc.ts";

test("withSystemPath adds the sbin directories cron leaves out, keeps order and no duplicates", () => {
  const p = withSystemPath("/usr/bin:/bin");
  expect(p.split(":")).toEqual(["/usr/bin", "/bin", "/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/sbin"]);
  expect(withSystemPath(undefined).split(":")).toContain("/usr/sbin");
});

test("the binary finds installed tools under cron's PATH=/usr/bin:/bin", () => {
  const r = spawnSync("env", ["-i", "PATH=/usr/bin:/bin", process.execPath, "src/cli.ts", "tools"], { encoding: "utf8", cwd: join(import.meta.dir, "..") });
  const out = r.stdout;
  const got = new Map(out.split("\n").filter((l) => l !== "").map((l) => { const [n, w] = l.split("\t"); return [n ?? "", w ?? ""] as const; }));
  for (const t of TOOLS) if (resolveTool(t, withSystemPath(undefined)) !== null) expect(got.get(t)).not.toBe("MISSING");
});

test("a program that cannot start is exit 127 with a log line, not a thrown error", async () => {
  const d = mkdtempSync(join(tmpdir(), "dops-guard-")); const log = join(d, "x.log");
  const j = startJob("nope", "dops-no-such-program-xyz", [], log);
  expect(await j.exited).toBe(127);
  expect(readFileSync(log, "utf8")).toContain("could not start");
});

test("a scheduled run that throws is closed, unlocks, puts the soak marker back and returns 1", async () => {
  const root = mkdtempSync(join(tmpdir(), "dops-guard-")); const paths = pathsFor(root);
  mkdirSync(paths.var, { recursive: true }); mkdirSync(join(paths.runs, "run-1"), { recursive: true });
  writeFileSync(join(paths.runs, "run-1", "state.json"), JSON.stringify({ tag: "running", runId: "run-1", step: "memory", since: "2026-12-22T02:17:00Z", heartbeat: "2026-12-22T02:17:01Z" }));
  writeFileSync(join(paths.var, "test.lock"), "x 1");
  const marker = join(paths.var, "soak.pending");
  const code = await guardedRun(paths, "night soak", marker, async () => { throw new Error("Executable not found in $PATH: \"memtester\""); });
  expect(code).toBe(1);
  expect(existsSync(marker)).toBe(true);
  expect(existsSync(join(paths.var, "test.lock"))).toBe(false);
  expect(JSON.parse(readFileSync(join(paths.runs, "run-1", "state.json"), "utf8")).tag).toBe("finished");
});
