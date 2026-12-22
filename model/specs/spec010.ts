import type { Spec } from "../schema.ts";

/** Requirement ids of spec 010. The spec must have exactly these. */
export type Spec010Requirements =
  | "010-R1"
  | "010-R2"
  | "010-R3"
  | "010-R4"
  | "010-R5"
  | "010-R6"
  | "010-R7";

export const spec010: Spec<Spec010Requirements> = {
  number: "010",
  slug: "wipe-disks",
  title: "Wipe disks (optional, after triage) (RETIRED by spec 031; the per-disk wipe-test stays)",
  ownersWords: [{ date: "2026-12-20", words: "After a machine has been triaged, the owner may want every internal disk completely erased, not just re-partitioned." }],
  blocks: [
    { kind: "paragraph", text: "RETIRED by spec 031 (owner, 2026-12-22): the whole-disk wipe belonged to the stick. The per-disk `wipe-test` with its typed serial confirmation stays. This text stays as the record." },
    { kind: "paragraph", text: "The installer only re-partitions (quick initialisation); old data outside the new partitions stays on the medium." },
    { kind: "heading", text: "Requirements" },
    { kind: "requirements" },
    { kind: "heading", text: "Not in scope" },
    { kind: "paragraph", text: "Cryptographic certification (NIST 800-88 attestation), HPA/DCO and hidden areas beyond what ATA secure erase covers, drive firmware attacks." },
  ],
  requirements: {
    "010-R1": { text: "A separate stick boot entry, \"device-oat: WIPE every internal disk (after triage)\", boots the live system with `oat.mode=wipe`. The installer does not run in this mode. Nothing is ever wiped by the install entry or by the tests." },
    "010-R2": { text: "The wipe lists the internal disks (never the stick, never removable USB disks) with model, serial, size, and what it holds, then requires the person at the console to type `ERASE`. No console means no wipe. A 90 s silence cancels." },
    "010-R3": { text: "Method order per disk, first that works and verifies wins:\n  - NVMe: `nvme sanitize` block erase (if the controller advertises it, polled to completion), then `nvme format --ses=1`, then `blkdiscard --secure`, then `blkdiscard`, then a full zero overwrite.\n  - SATA SSD: ATA secure erase (when not frozen), then `blkdiscard --secure`, `blkdiscard`, overwrite.\n  - HDD, unknown: ATA secure erase when available, else full zero overwrite." },
    "010-R4": { text: "Verification: 64 sample regions of 1 MiB spread over the whole disk (always including the first and last) are read back. Any non-zero byte after a discard or format sends the disk to the next method; after the final overwrite it is a failure." },
    "010-R5": { text: "Output: a per-disk certificate (JSON in /var/device-oat/wipes, copied to the stick's device-oat/ folder) with serial, method used, methods tried, start and end time, sampled regions, result. An HTML email \"WIPE COMPLETE\" or \"WIPE FAILED\" with the same facts in plain words. The machine then powers off." },
    "010-R6": { text: "Safe by construction: pure planning code (`src/commands/wipe-disks.ts`) decides which disks and which methods; it is unit tested. A failure on one disk never stops the others." },
    "010-R7": { text: "A wiped machine has no operating system. The READY/triage flow is not part of this mode." },
  },
};
