import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expectations } from "../model/expected.ts";
import { pins } from "../model/pins.ts";
import { realHost } from "../src/live/host.ts";
import { differences, readLive, type Host } from "../src/live/reader.ts";
import { pinProblems } from "../tools/pins.ts";

const fake = (over: Partial<Host> = {}): Host => ({
  stat: async (p) => (p === "/home/s-device-oat/.local/bin" || p === "/home/s-device-oat/.config/device-oat" || p === "/home/s-device-oat/.local/state/device-oat" ? { type: "dir", mode: 0o755 } : null),
  run: async (cmd, args) => {
    if (cmd === "systemctl") return { ok: true, stdout: args.includes("--user") ? "ActiveState=active\n" : "active\n" };
    if (cmd.endsWith("osqueryd")) return { ok: true, stdout: `osqueryd version ${pins.find((p) => p.name === "osquery")?.version}` };
    if (args.includes("--version")) return { ok: true, stdout: `otelcol-contrib version ${pins.find((p) => p.name === "otelcol-contrib")?.version}` };
    return null;
  },
  ...over,
});

describe("live against the records", () => {
  test("a machine that matches has no differences", async () => expect(differences(await readLive(fake(), expectations))).toEqual([]));
  test("a stopped service is named", async () => {
    const d = differences(await readLive(fake({ run: async (c, a) => (c === "systemctl" && a[5] === "device-oat-pgdbp" ? { ok: true, stdout: "ActiveState=inactive\n" } : fake().run(c, a)) }), expectations));
    expect(d.map((l) => l.expectation.id)).toEqual(["exp-unit-pgdbp"]);
  });
  test("a wrong version is named, and an unreadable one is a difference, not a pass", async () => {
    const d = differences(await readLive(fake({ run: async (c, a) => (c.endsWith("osqueryd") ? { ok: true, stdout: "4.0.0" } : c.endsWith("otelcol-contrib") ? null : fake().run(c, a)) }), expectations));
    expect(d.map((l) => l.outcome.kind).sort()).toEqual(["output-differs", "unreadable"]);
  });
  test("a loose mail key file is named", async () => {
    const d = differences(await readLive(fake({ stat: async (p) => (p === "/home/s-device-oat/.config/device-oat/mail.conf" ? { type: "file", mode: 0o100644 } : fake().stat(p)) }), expectations));
    expect(d).toHaveLength(1);
    expect(d[0]?.outcome).toEqual({ kind: "wrong-mode", found: 0o644 });
  });
  test("where device-oat is not installed, installed-only facts are skipped and the rest still reported", async () => {
    const lines = await readLive(fake({ stat: async () => null }), expectations);
    expect(lines.filter((l) => l.outcome.kind === "skipped")).toHaveLength(expectations.filter((e) => e.applies === "installed").length);
    expect(differences(lines).map((l) => l.expectation.id)).toEqual(["exp-opt"]);
  });
  test("the real host reads a re-rooted tree and never writes to it", async () => {
    const root = mkdtempSync(join(tmpdir(), "oat-live-"));
    try {
      for (const d of ["home/s-device-oat/.local/bin", "home/s-device-oat/.config/device-oat", "home/s-device-oat/.local/state/device-oat"]) mkdirSync(join(root, d), { recursive: true });
      writeFileSync(join(root, "home/s-device-oat/.config/device-oat/mail.conf"), "x"); chmodSync(join(root, "home/s-device-oat/.config/device-oat/mail.conf"), 0o600);
      const lines = await readLive(realHost(root), expectations.filter((e) => e.observe.kind === "path-type" || e.observe.kind === "file-mode"));
      expect(differences(lines)).toEqual([]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe("pins", () => {
  test("the pins are well formed", () => expect(pinProblems(pins)).toEqual([]));
  test("a bad pin is named", () => expect(pinProblems([{ name: "x", version: "1", sha256: "zz", source: "install" }]).length).toBe(2));
});
