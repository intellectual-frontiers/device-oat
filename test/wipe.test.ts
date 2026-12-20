import { describe, expect, test } from "bun:test";
import { bytes } from "../src/core/brand.ts";
import type { DiskIdentity, DiskRole } from "../src/domain/types.ts";
import { eraseCandidates, planWipe } from "../src/commands/wipe-test.ts";

const d = (name: string, role: DiskRole, serial = "S1"): DiskIdentity => ({ name, path: `/dev/${name}`, kind: "ssd", sizeBytes: bytes(1e11), model: "M", serial, firmware: "", role });
const disks = [d("sda", { tag: "system" }, "SA"), d("sdb", { tag: "test-target" }), d("sdc", { tag: "boot-media" }, "SC"), d("sdd", { tag: "removable-other" }, "SD"), d("sde", { tag: "test-target" }, "")];

describe("wipe safety", () => {
  test("system disk is refused whatever is typed", () => expect(planWipe(disks, "sda", "SA").tag).toBe("err"));
  test("installer stick is refused", () => expect(planWipe(disks, "/dev/sdc", "SC").tag).toBe("err"));
  test("other USB disks are refused", () => expect(planWipe(disks, "sdd", "SD").tag).toBe("err"));
  test("unknown disk is refused", () => expect(planWipe(disks, "sdz", "S1").tag).toBe("err"));
  test("a disk without a serial is refused", () => expect(planWipe(disks, "sde", "")).toMatchObject({ tag: "err", error: { tag: "no-serial" } }));
  test("wrong or missing serial is refused", () => {
    expect(planWipe(disks, "sdb", "nope")).toMatchObject({ tag: "err", error: { tag: "serial-not-confirmed" } });
    expect(planWipe(disks, "sdb", null).tag).toBe("err");
  });
  test("the right serial on a test target is allowed", () => expect(planWipe(disks, "/dev/sdb", "S1").tag).toBe("ok"));
  test("a serial shared by two disks cannot identify one", () => expect(planWipe([d("sdb", { tag: "test-target" }), d("sdf", { tag: "test-target" })], "sdb", "S1").tag).toBe("err"));
  test("erase methods per kind", () => { expect(eraseCandidates("nvme")[0]).toBe("blkdiscard-secure"); expect(eraseCandidates("hdd")).toEqual(["overwrite"]); });
});
