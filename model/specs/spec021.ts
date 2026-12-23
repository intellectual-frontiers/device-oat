import type { Spec } from "../schema.ts";

/** Requirement ids of spec 021. The spec must have exactly these. */
export type Spec021Requirements =
  | "021-FR-001"
  | "021-FR-002"
  | "021-FR-003"
  | "021-FR-004";

export const spec021: Spec<Spec021Requirements> = {
  number: "021",
  slug: "firmware-facts",
  title: "Firmware facts in mails and telemetry, firmware checks early",
  ownersWords: [
    { date: "2026-12-21", words: "Make sure bios and firmware details are in the emails and telemetry so they can be flashed when available. Do firmware updates as early as possible in the process." },
  ],
  blocks: [
  ],
  requirements: {
    "021-FR-001": { text: "`device-ops oat firmware-facts` reports BIOS/UEFI vendor, version and date, system and board model, CPU microcode, embedded controller and NVMe/SATA drive firmware, read-only from sysfs and /proc." },
    "021-FR-002": { text: "the same facts are OpenTelemetry resource attributes (`device.bios.*`, `device.board`, `device.cpu.microcode`, `device.drive.*`) on everything the collector and device-oat emit, and an osquery `platform_info` snapshot is in the pack." },
    "021-FR-003": { text: "the facts are in the INSTALL STARTED and INSTALL FINISHED mails, the TRIAGE STARTED mail and the machine card (BIOS / UEFI row) of every later mail." },
    "021-FR-004": { text: "firmware work starts as early as possible: the installer collects the facts right after the network check, and the first start runs `device-ops oat firmware check` (fwupd/LVFS) before the tests, mailing what is behind; BIOS updates fwupd cannot do are reported as a line to check at the maker's site for the exact model." },
  },
};
