import type { Spec } from "../schema.ts";

/** Requirement ids of spec 003. The spec must have exactly these. */
export type Spec003Requirements =
  | "003-FR-001"
  | "003-FR-002"
  | "003-FR-003"
  | "003-FR-004"
  | "003-FR-005"
  | "003-FR-006"
  | "003-FR-007"
  | "003-FR-008"
  | "003-FR-009";

export const spec003: Spec<Spec003Requirements> = {
  number: "003",
  slug: "installer-stick",
  title: "Feature Specification: Install-first installer stick (RETIRED by spec 031)",
  ownersWords: [],
  blocks: [
    { kind: "paragraph", text: "RETIRED by spec 031 (owner, 2026-12-22): device-oat assumes an installed operating system, so there is no stick. This text stays as the record." },
    { kind: "paragraph", text: "**Feature Branch**: `003-installer-stick` | **Created**: 2026-12-20 | **Status**: Draft **Input**: \"Triage should begin by installing the slimmest Debian 13 on the first hard disk with username `snshah` password `changeme`, plus all test software in /etc/device-oat. Reboot, then after first boot email the system information. If it cannot get that far assume bad hardware. Otherwise run the tests with all the same functionality. When finished email final judgements and shut down. During install also set up sshd, and say in the first email how to connect over SSH and see what it is doing.\"" },
    { kind: "heading", text: "User Scenarios & Testing" },
    { kind: "heading", text: "User Story 1 - Stick installs the controller and Debian (P1)", level: 3 },
    { kind: "paragraph", text: "An operator boots a spare machine from the stick, sees the hardware summary and a countdown, and Debian 13 plus device-oat are installed on the first internal disk. The machine reboots from that disk. **Independent Test (Hyper-V)**: boot a Generation 2 VM from the stick image; the VM reboots into its own disk. **Acceptance**: 1. The installer never selects a USB disk. 2. A countdown of at least 60 s, cancelled by any key, precedes the erase. 3. sshd is enabled; user `snshah` exists with password `changeme` expired for first login; root cannot log in over SSH." },
    { kind: "heading", text: "User Story 2 - First boot tells you how to reach it (P1)", level: 3 },
    { kind: "paragraph", text: "On first boot from disk, with no login needed, the machine emails its system information and exactly how to connect (`ssh snshah@<address>`, and the `device-oat status`, `logs -f`, `report` commands)." },
    { kind: "heading", text: "User Story 3 - Tests run, then verdict and shutdown (P1)", level: 3 },
    { kind: "paragraph", text: "After the first-boot email the controller runs `test` at the configured depth, emails the verdict, removes the mail key from the disk and powers off." },
    { kind: "heading", text: "User Story 4 - A machine that cannot get that far is explained (P2)", level: 3 },
    { kind: "paragraph", text: "If the first-boot email never arrives, the log on the stick (and the installer's own email, if the network was up) says how far the install got. \"Bad hardware\" is declared only for disk or crash failures." },
    { kind: "heading", text: "Edge Cases", level: 3 },
    { kind: "paragraph", text: "No network at install: install from the image's own root filesystem (no download); report on the stick only. BIOS boots the stick again: the installer sets the next boot to the disk and, if it finds itself booted again after a finished install, shows \"remove the stick\" instead of reinstalling. Disk smaller than 8 GiB: refuse with a plain message." },
    { kind: "heading", text: "Requirements" },
    { kind: "requirements" },
    { kind: "heading", text: "Success Criteria" },
    {
      kind: "bullets",
      items: [
        "**SC-001**: Following the README, a person produces a stick and installs a Hyper-V VM end to end without other help.",
        "**SC-002**: The final shutdown powers the VM off (Hyper-V state Off) without forcing.",
        "**SC-003**: The installer never writes to a disk the operator did not see listed in the countdown screen.",
      ],
    },
    { kind: "heading", text: "Honesty about the install (owner, 2026-12-20)" },
    { kind: "paragraph", text: "The install copies a prebuilt Debian 13 image from the stick and only quick-formats the disk; old data is not securely wiped. The installer screen, INSTALL STARTED, INSTALL FINISHED and READY TO TRIAGE must say so in plain words, so nobody assumes a from-scratch install or a secure erase. A complete wipe is spec 010 (stick entry WIPE)." },
  ],
  requirements: {
    "003-FR-001": { text: "The stick is a standard FAT32 image (BIOS and UEFI boot), settings in its `device-oat/` folder, never containing secrets in the image." },
    "003-FR-002": { text: "The installed system is copied from the stick's own root filesystem (squashfs), slimmed, so no download is needed." },
    "003-FR-003": { text: "The installer leaves the rest of the install disk as a raw test partition for full write-testing later." },
    "003-FR-004": { text: "First boot is a systemd service, not a login." },
    "003-FR-005": { text: "sshd is enabled during install; SSH is limited to private network ranges by the firewall; `snshah` password is expired (`chage -d 0`)." },
    "003-FR-006": { text: "The first-boot email contains system information, IP addresses, host name and the SSH command lines." },
    "003-FR-007": { text: "At the end the mail key is deleted from the disk and the machine powers off with the standard Debian shutdown." },
    "003-FR-008": { text: "The stick has a boot-menu entry to interrogate without installing or erasing anything." },
    "003-FR-009": { text: "Wired-network failure is reported distinctly from disk and crash failures." },
  },
};
