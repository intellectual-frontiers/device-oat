import { expect, test } from "bun:test";
import { partitionArgs, planInstall } from "../src/install/plan.ts";
import { bytes } from "../src/core/brand.ts";
import type { DiskIdentity } from "../src/domain/types.ts";

const d = (name: string, kind: DiskIdentity["kind"], gib: number, role: DiskIdentity["role"]["tag"] = "test-target"): DiskIdentity => ({
  name, path: `/dev/${name}`, kind, sizeBytes: bytes(gib * 1024 ** 3), model: "m", serial: "s", firmware: "", role: { tag: role },
});

test("first internal disk is chosen; stick and usb are never candidates", () => {
  const p = planInstall([d("sda", "usb", 32, "boot-media"), d("nvme0n1", "nvme", 512), d("sdb", "hdd", 1000)], () => "none" as const);
  expect(p.tag).toBe("install");
  if (p.tag === "install") { expect(p.disk.name).toBe("nvme0n1"); expect(p.existing).toBe("none"); expect(p.testPartitionBytes).toBeGreaterThan(400 * 1024 ** 3); }
});
test("an existing installation is flagged as reinstall", () => {
  const p = planInstall([d("sda", "ssd", 256)], () => "foreign" as const);
  expect(p.tag === "install" && p.existing).toBe("foreign");
});
test("no internal disk is reported as a cabling/BIOS problem, not a verdict", () => {
  const p = planInstall([d("sda", "usb", 32, "boot-media")], () => "none" as const);
  expect(p.tag === "no-disk" && p.reason).toBe("only-removable");
  const q = planInstall([], () => "none" as const);
  expect(q.tag === "no-disk" && q.reason).toBe("no-internal-disk");
});
test("too small disk is its own reason", () => {
  const p = planInstall([d("sda", "ssd", 8.5)], () => "none" as const);
  expect(p.tag === "no-disk" && p.reason).toBe("disk-too-small");
});
test("small disks get no raw test partition", () => {
  const p = planInstall([d("sda", "ssd", 10)], () => "none" as const);
  if (p.tag !== "install") throw new Error("expected install");
  expect(partitionArgs("/dev/sda", p).some((a) => a.startsWith("-n4"))).toBe(false);
});
