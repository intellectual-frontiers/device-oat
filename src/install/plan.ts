/** Pure installer planning: which disk gets Debian, and how it is partitioned. No I/O here. */
import type { DiskIdentity } from "../domain/types.ts";

export const MIN_INSTALL_BYTES: number = 9 * 1024 ** 3;

/** What the target disk holds now. "device-oat" = a finished device-oat install (never erased unattended). */
export type Existing = "none" | "foreign" | "device-oat";

export type InstallPlan =
  | { readonly tag: "install"; readonly disk: DiskIdentity; readonly testPartitionBytes: number; readonly existing: Existing; readonly otherDisks: readonly string[] }
  | { readonly tag: "no-disk"; readonly reason: NoDiskReason; readonly detail: string };

/** Why there is nothing to install on. Distinct reasons so the email can say what to do, not just "bad hardware". */
export type NoDiskReason = "no-internal-disk" | "disk-too-small" | "only-removable";

const gib = (n: number): string => `${(n / 1024 ** 3).toFixed(1)} GiB`;

/**
 * The target is the first internal disk (in kernel order) that is large enough.
 * The boot stick, USB disks and the disk that holds the running system are never candidates.
 * `hadSystem` tells the caller that the chosen disk already carried an installation, which is erased after the countdown.
 */
export const planInstall = (disks: readonly DiskIdentity[], inspect: (d: DiskIdentity) => Existing): InstallPlan => {
  const internal = disks.filter((d) => d.kind !== "usb" && d.role.tag === "test-target");
  if (internal.length === 0) {
    const usbOnly = disks.some((d) => d.kind === "usb" || d.role.tag === "removable-other");
    return {
      tag: "no-disk",
      reason: usbOnly ? "only-removable" : "no-internal-disk",
      detail: usbOnly
        ? "Only USB disks were found. Check that the internal drive is connected (SATA/NVMe cable or slot) and enabled in the BIOS (AHCI/NVMe mode)."
        : "No internal disk was found. Check that the drive is connected and enabled in the BIOS (AHCI/NVMe mode); if it is, the controller or drive is dead.",
    };
  }
  const big = internal.find((d) => Number(d.sizeBytes) >= MIN_INSTALL_BYTES);
  if (!big) {
    const largest = Math.max(...internal.map((d) => Number(d.sizeBytes)));
    return { tag: "no-disk", reason: "disk-too-small", detail: `The largest internal disk is ${gib(largest)}; at least ${gib(MIN_INSTALL_BYTES)} is needed.` };
  }
  const size = Number(big.sizeBytes);
  // Keep the system small (8 GiB root); everything after it is a raw partition for destructive surface tests.
  const testPartitionBytes = Math.max(0, size - MIN_INSTALL_BYTES - 1024 ** 3);   // root is 8 GiB; 1 GiB is boot/EFI/slack
  return { tag: "install", disk: big, testPartitionBytes, existing: inspect(big), otherDisks: internal.filter((d) => d !== big).map((d) => `${d.path} ${d.model} ${gib(Number(d.sizeBytes))}`) };
};

/** sgdisk argument list for the plan: BIOS boot, ESP, root (8 GiB), raw test area (rest). */
export const partitionArgs = (disk: string, p: Extract<InstallPlan, { tag: "install" }>): readonly string[] => {
  const args = ["-n1:0:+1M", "-t1:ef02", "-c1:biosboot", "-n2:0:+512M", "-t2:ef00", "-c2:esp", "-n3:0:+8G", "-t3:8300", "-c3:root"];
  if (p.testPartitionBytes >= 2 * 1024 ** 3) args.push("-n4:0:0", "-t4:8300", "-c4:oat-raw");
  return [...args, disk];
};
