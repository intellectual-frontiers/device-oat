import { expect, test } from "bun:test";
import { classifyFioError, diskSampleJobs, heatCurve, judgeCurve, plateaued, proven, type TempSample } from "../src/run/fast.ts";
import type { SmartReading } from "../src/domain/types.ts";
import { celsius, percent } from "../src/core/brand.ts";

const ramp = (to: number, secs: number, plateauAt: number): TempSample[] => Array.from({ length: secs / 2 }, (_, i) => ({ atSec: i * 2, c: 40 + Math.min(i * 2, plateauAt) / plateauAt * (to - 40) }));

test("plateau: rising is not settled, flat for 3 minutes is", () => {
  expect(plateaued(ramp(80, 300, 600))).toBe(false);
  expect(plateaued(ramp(80, 600, 200))).toBe(true);
  expect(plateaued([])).toBe(false);
});
test("heat curve and judgement", () => {
  const c = heatCurve(ramp(80, 600, 200));
  expect(c).not.toBeNull();
  if (c === null) return;
  expect(judgeCurve(c, [])).toEqual({ tag: "no-baseline" });
  expect(judgeCurve(c, [{ ...c }]).tag).toBe("normal");
  expect(judgeCurve({ ...c, plateauC: c.plateauC + 12 }, [c]).tag).toBe("outlier");
});
test("disk sample jobs read only, ends plus random", () => {
  const j = diskSampleJobs("/dev/nvme0n1", 500 * 1024 ** 3, { edgePercent: 2, randomRegions: 300, regionMiB: 16 });
  expect(j.length).toBe(3);
  for (const a of j) expect(a).toContain("--readonly");
  expect(j[1]?.some((x) => x.startsWith("--offset=") && Number(x.slice(9)) > 400 * 1024 ** 3)).toBe(true);
});
test("proven disk", () => {
  const ok: SmartReading = { tag: "available", overallPassed: true, powerOnHours: 9000, temperature: celsius(40), wearPercent: percent(5), reallocated: 0, pending: 0, uncorrectable: 0, reportedUncorrect: 0, crcErrors: 0, nvme: { criticalWarning: 0, mediaErrors: 0, availableSpare: null, spareThreshold: 0, unsafeShutdowns: null }, warningTemperature: null };
  expect(proven(ok)).toBe(true);
  expect(proven({ ...ok, reallocated: 2 })).toBe(false);
  expect(proven({ tag: "unavailable", why: "none" })).toBe(false);
});
test("every direct read starts and ends on a 1 MiB boundary (40 GiB test disk with an odd size)", () => {
  for (const size of [42090679501, 500107862016, 40 * 1024 ** 3 + 12345]) {
    for (const a of diskSampleJobs("/dev/sda", size, { edgePercent: 2, randomRegions: 300, regionMiB: 16 })) {
      for (const x of a) { const m = /^--(offset|size)=(\d+)$/.exec(x); if (m !== null) expect(Number(m[2]) % (1024 ** 2)).toBe(0); }
    }
  }
});
test("an EINVAL or permission error is never a disk fault, a real I/O error is", () => {
  expect(classifyFioError(22).tag).toBe("not-a-disk-fault");
  expect(classifyFioError(13).tag).toBe("not-a-disk-fault");
  expect(classifyFioError(5).tag).toBe("disk-error");
  expect(classifyFioError(0).tag).toBe("ok");
});
