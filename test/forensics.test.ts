import { expect, test } from "bun:test";
import { bootLine, heartbeat, lastBeat, tail } from "../src/forensics/records.ts";
import { alarming, busy, judge } from "../src/forensics/verdict.ts";
import { isReaderCommand, stopService } from "../src/forensics/units.ts";

const r = { host: "asrock4x4-4800u-01", bootId: "b1" };

test("verdicts", () => {
  expect(judge({ cleanStop: undefined, lastBeat: undefined, pstore: false }).kind).toBe("first-boot");
  expect(judge({ cleanStop: "commanded reboot", lastBeat: { load1: 9, hottestC: 99 }, pstore: false }).kind).toBe("clean-stop");
  expect(judge({ cleanStop: undefined, lastBeat: { load1: 0.1, hottestC: 41 }, pstore: false }).kind).toBe("unclean-idle");
  expect(judge({ cleanStop: undefined, lastBeat: { load1: 3, hottestC: 60 }, pstore: false }).kind).toBe("unclean-busy");
  expect(judge({ cleanStop: undefined, lastBeat: { load1: 0.2, hottestC: 90 }, pstore: false }).kind).toBe("unclean-busy");
  expect(judge({ cleanStop: "x", lastBeat: undefined, pstore: true }).kind).toBe("panic-or-oops");
  expect(busy({ load1: 1.9, hottestC: 84 })).toBe(false);
  expect(alarming({ kind: "clean-stop", marker: "m" })).toBe(false);
});

test("records round-trip and are valid JSON", () => {
  const line = heartbeat(r, { load1: 1.5, load5: 1, tempsC: [50, 71], memAvailKb: 1000, uptimeS: 5 }, 1_700_000_000);
  const j = JSON.parse(line);
  expect(j.resource["host.name"]).toBe(r.host);
  expect(j.attributes.temps_c).toEqual([50, 71]);
  expect(lastBeat(line)).toEqual({ load1: 1.5, hottestC: 71 });
  expect(lastBeat("junk")).toBeUndefined();
  const b = JSON.parse(bootLine(r, { kind: "unclean-idle", beat: { load1: 0, hottestC: undefined } }, "6.12 \"x\"", "quiet\nsplash", 1));
  expect(b.severityText).toBe("ERROR");
  expect(b.attributes.previous_boot).toBe("unclean-idle");
  expect(b.attributes.cmdline).toBe("quiet\nsplash");
});

test("tail and reader commands", () => {
  expect(tail("a\nb\n\nc\n", 2)).toEqual(["b", "c"]);
  expect(isReaderCommand("bundle")).toBe(true);
  expect(isReaderCommand("rm -rf /")).toBe(false);
  expect(stopService).toContain("device-ops oat forensics stop");
});
