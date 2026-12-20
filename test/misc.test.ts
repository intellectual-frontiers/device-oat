import { describe, expect, test } from "bun:test";
import { parseArgs } from "../src/cli.ts";
import { object, str, num, array, orElse } from "../src/core/decode.ts";
import { parseMailConf } from "../src/mail/mail.ts";
import { decodeSmart } from "../src/collect/smart.ts";
import { parseDimms, pickMachineId } from "../src/collect/inventory.ts";
import { pathsFor } from "../src/core/paths.ts";

describe("decode", () => {
  test("decodes and reports a precise path", () => {
    const d = object({ a: str, b: array(num), c: orElse(num, 7) });
    expect(d({ a: "x", b: [1, 2] })).toEqual({ tag: "ok", value: { a: "x", b: [1, 2], c: 7 } });
    const bad = d({ a: "x", b: [1, "z"] });
    expect(bad.tag === "err" && bad.error.path).toBe("$.b[1]");
  });
});
describe("cli", () => {
  test("parses commands", () => {
    expect(parseArgs(["interrogate", "--no-email"])).toEqual({ tag: "interrogate", email: false });
    expect(parseArgs(["test", "--depth", "quick"])).toEqual({ tag: "test", depth: "quick", full: false });
    expect(parseArgs(["wipe-test", "/dev/sdb", "--confirm", "S9"])).toEqual({ tag: "wipe-test", disk: "/dev/sdb", confirmSerial: "S9" });
    expect(parseArgs(["nope"]).tag).toBe("unknown");
  });
});
describe("mail.conf", () => {
  test("cloudflare with CRLF and BOM", () => {
    const r = parseMailConf("\uFEFFMAIL_TO=a@b.test\r\nMAIL_FROM=c@d.test\r\nCF_ACCOUNT_ID=acc\r\nCF_API_TOKEN=tok\r\n");
    expect(r.tag === "ok" && r.value.tag).toBe("cloudflare");
  });
  test("example values are rejected", () => expect(parseMailConf("MAIL_TO=you@example.com\nMAIL_FROM=x@y.test\nSMTP_URL=smtp://h").tag).toBe("err"));
  test("neither transport", () => expect(parseMailConf("MAIL_TO=a@b.test\nMAIL_FROM=c@d.test").tag).toBe("err"));
});
describe("smart", () => {
  test("NVMe percentage used becomes wear", () => {
    const s = decodeSmart({ smart_status: { passed: true }, temperature: { current: 43 }, power_on_time: { hours: 26383 }, nvme_smart_health_information_log: { percentage_used: 60, media_errors: 0, available_spare: 100, available_spare_threshold: 10 } });
    expect(s.tag === "available" ? Number(s.wearPercent) : -1).toBe(60);
  });
  test("no smart_status means unavailable", () => expect(decodeSmart({}).tag).toBe("unavailable"));
});
describe("inventory", () => {
  test("dimm parsing", () => expect(parseDimms("Memory Device\n\tSize: 32 GB\n\tLocator: DIMM 0\n\tType: DDR4\n\tSpeed: 3200 MT/s\n\tManufacturer: X\n")[0]?.size).toBe("32 GB"));
  test("machine id skips placeholder serials", () => {
    expect(String(pickMachineId("To Be Filled By O.E.M.", "a8:a1:59:57:b7:d1", "u"))).toBe("a8a15957b7d1");
    expect(String(pickMachineId("G6BE84300K3K", "aa", "u"))).toBe("G6BE84300K3K");
  });
});
describe("paths", () => { test("re-rooting", () => expect(pathsFor("/tmp/x").runs).toBe("/tmp/x/var/device-oat/runs")); });
import { connectText } from "../src/commands/firstboot.ts";
import { recover } from "../src/run/state.ts";
describe("firstboot", () => {
  test("connect text names the address and commands", () => {
    const t = connectText("box1", ["192.168.1.50"]);
    expect(t).toContain("ssh snshah@192.168.1.50"); expect(t).toContain("device-oat logs -f"); expect(t).toContain("9464");
  });
  test("no network address is explained", () => expect(connectText("b", [])).toContain("check the cable"));
});
describe("recovery", () => {
  test("a running state at boot means the run died", () => expect(recover({ tag: "running", runId: "r", step: "memory", since: "s", heartbeat: "h" })).toMatchObject({ tag: "died-during", step: "memory" }));
  test("two crashes skip the step", () => expect(recover({ tag: "crashed", runId: "r", step: "cpu", lastHeartbeat: "h", count: 2 })).toMatchObject({ tag: "resume-after-crash" }));
  test("finished means nothing to do", () => expect(recover({ tag: "finished", runId: "r", at: "a", verdict: "reuse" }).tag).toBe("nothing"));
});
