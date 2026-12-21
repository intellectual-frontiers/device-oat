import { describe, expect, test } from "bun:test";
import { celsius, seconds } from "../src/core/brand.ts";
import { evaluate } from "../src/evaluate/verdict.ts";
import { disk, evidence, goodSmart, thermal } from "./fixtures.ts";

const tag = (e: ReturnType<typeof evidence>) => evaluate(e).verdict.tag;

describe("verdict", () => {
  test("a clean machine is reusable", () => expect(tag(evidence())).toBe("reuse"));
  test("failed memory retires the machine", () =>
    expect(tag(evidence({ memory: { tag: "failed", data: { testedMiB: 1, passes: 1, seconds: seconds(1) }, why: "bad bits" } }))).toBe("retire"));
  test("a heat stop is RETEST COOLING and not a memory failure", () => {
    const r = evaluate(evidence({ thermal: thermal({ aborted: true, peak: celsius(98) }), memory: { tag: "aborted", why: "overheated" }, cpu: { tag: "aborted", why: "overheated" } }));
    expect(r.verdict.tag).toBe("retest-cooling");
    expect(r.machineFindings.some((f) => f.code === "memory-failed")).toBe(false);
    expect(r.machineFindings.some((f) => f.code === "stopped-for-heat")).toBe(true);
  });
  test("95 C on a chip whose limit is 105 C is not a failure", () =>
    expect(tag(evidence({ thermal: thermal({ tjmax: celsius(105), pauseLimit: celsius(95), abortLimit: celsius(102), peak: celsius(94) }) }))).toBe("reuse"));
  test("close to the chip limit is only a caution", () => expect(tag(evidence({ thermal: thermal({ peak: celsius(93) }) }))).toBe("reuse-with-caution"));
  test("failed SMART on every disk means reuse with a new disk", () =>
    expect(tag(evidence({ disks: [disk({ ...goodSmart, overallPassed: false })] }))).toBe("reuse-new-disk"));
  test("NVMe media errors fail the disk", () => {
    const r = evaluate(evidence({ disks: [disk({ ...goodSmart, nvme: { ...goodSmart.nvme, mediaErrors: 4 } })] }));
    expect(r.disks[0]?.verdict).toBe("fail");
  });
  test("60% wear alone is fine, 75% is a caution, 90% fails", () => {
    const w = (n: number) => evaluate(evidence({ disks: [disk({ ...goodSmart, wearPercent: n as never })] })).disks[0]?.verdict;
    expect([w(60), w(75), w(90)]).toEqual(["pass", "warn", "fail"]);
  });
  test("a failed install is only a warning", () => expect(tag(evidence({ installOk: false }))).toBe("reuse-with-caution"));
  test("no wired link is a caution", () => {
    const e = evidence(); const inv = { ...e.inventory, network: e.inventory.network.map((n) => ({ ...n, link: false })) };
    expect(tag({ ...e, inventory: inv })).toBe("reuse-with-caution");
  });
  test("memory stopped by its time limit is a partial pass with a warning, not a plain pass", () => {
    const r = evaluate(evidence({ memory: { tag: "passed", data: { testedMiB: 25000, passes: 0, seconds: seconds(5400) } } }));
    expect(r.machineFindings.some((f) => f.code === "memory-partial")).toBe(true);
    expect(r.verdict.tag).not.toBe("retire");
  });
});
