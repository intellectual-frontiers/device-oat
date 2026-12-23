import type { Spec } from "../schema.ts";

/** Requirement ids of spec 001. The spec must have exactly these. */
export type Spec001Requirements =
  | "001-FR-001"
  | "001-FR-002"
  | "001-FR-003"
  | "001-FR-004"
  | "001-FR-005"
  | "001-FR-006"
  | "001-FR-007"
  | "001-FR-008"
  | "001-FR-009";

export const spec001: Spec<Spec001Requirements> = {
  number: "001",
  slug: "controller-cli",
  title: "Feature Specification: Controller CLI (`device-oat`)",
  ownersWords: [],
  blocks: [
    { kind: "paragraph", text: "**Feature Branch**: `001-controller-cli` | **Created**: 2026-12-20 | **Status**: Draft **Input**: \"Make the triage a hardware interrogation capability which can be used anytime, not just once; CLI `device-oat`, strongly typed TypeScript on Bun, permanent part of the device.\"" },
    { kind: "heading", text: "User Scenarios & Testing" },
    { kind: "heading", text: "User Story 1 - Interrogate a machine safely, any time (Priority: P1)", level: 3 },
    { kind: "paragraph", text: "An operator runs `device-ops oat interrogate` on a machine, in service or not, and gets an inventory and health verdict in a minute or two, with nothing erased or written to a disk. **Why this priority**: it is the safe core that every other command builds on, and it works on machines in service. **Independent Test**: run it on a VM with several disks; the report lists the machine and every disk with its role, and no disk is written. **Acceptance Scenarios**:" },
    {
      kind: "numbered",
      items: [
        "**Given** a running machine, **When** `device-ops oat interrogate` runs, **Then** it prints a report with verdict, machine details, temperatures, and one row per disk with its role (system, boot media, test target).",
        "**Given** a mail configuration, **When** it finishes, **Then** the report is emailed unless `--no-email` is given.",
        "**Given** no SMART support on a disk, **Then** that disk is shown with a plain warning, not an error.",
      ],
    },
    { kind: "heading", text: "User Story 2 - Test a machine with heat protection (Priority: P1)", level: 3 },
    { kind: "paragraph", text: "`device-ops oat test --depth quick|standard|thorough` runs memory, CPU and non-destructive disk tests, with the thermal watchdog and live progress, and produces a verdict. **Independent Test**: run `quick` on a VM; progress shows every second; a simulated hot sensor pauses then stops the run; the report says \"stopped for heat\", not \"memory failed\". **Acceptance Scenarios**:" },
    {
      kind: "numbered",
      items: [
        "**Given** the CPU stays at or above the freeze limit for 10 s, **Then** the tests freeze and resume once cooled.",
        "**Given** the CPU stays at or above the stop limit for 30 s, **Then** the run ends, the verdict is RETEST COOLING, and memory and burn-in are reported as not tested.",
        "**Given** a single hot reading, **Then** nothing happens.",
      ],
    },
    { kind: "heading", text: "User Story 3 - Wipe and surface-test a non-system disk (Priority: P2)", level: 3 },
    { kind: "paragraph", text: "`device-ops oat wipe-test <disk> --confirm <serial>` erases and write-verifies a disk that is not the system disk or installer stick. **Independent Test**: wrong serial: refused; system disk: refused whatever is typed; right serial on a spare virtual disk: erased and verified. **Acceptance Scenarios**: as above; the report records the erase method and surface coverage." },
    { kind: "heading", text: "User Story 4 - Look at a past or running run (Priority: P2)", level: 3 },
    { kind: "paragraph", text: "`device-ops oat status`, `logs [-f]` and `report [run-id]` show the current or a past run, over SSH." },
    { kind: "heading", text: "Edge Cases", level: 3 },
    {
      kind: "bullets",
      items: [
        "Placeholder DMI serials (\"To Be Filled By O.E.M.\"): the machine id falls back to the first wired MAC.",
        "A disk over 256 GiB is sampled at standard depth and the report says so.",
        "A drive near its write endurance is tested lightly; wear is explained in the report.",
        "No sensors (virtual machine): the report says overheating could not be checked.",
      ],
    },
    { kind: "heading", text: "Requirements" },
    { kind: "heading", text: "Functional Requirements", level: 3 },
    { kind: "requirements" },
    { kind: "heading", text: "Key Entities", level: 3 },
    { kind: "paragraph", text: "Inventory, DiskIdentity (with role), SmartReading, Outcome (passed, failed, not-run, aborted), ThermalSummary, Evidence, Finding, Verdict, Report, Run." },
    { kind: "heading", text: "Success Criteria" },
    {
      kind: "bullets",
      items: [
        "**SC-001**: `bun run check` (type check and tests) passes with no `any`.",
        "**SC-002**: `interrogate` on a VM finishes in under 2 minutes and writes nothing to any disk.",
        "**SC-003**: Thermal policy tests cover spike, sustained pause, resume, stop, drive pause and held-too-long.",
        "**SC-004**: A person following the README can run each command and read the result without help.",
      ],
    },
    { kind: "heading", text: "Assumptions" },
    { kind: "paragraph", text: "Debian 13 with smartctl, nvme-cli, dmidecode, lsblk, memtester, stress-ng, stressapptest and fio installed by the installer. Root is required for most collection." },
  ],
  requirements: {
    "001-FR-001": { text: "Commands `interrogate`, `test`, `wipe-test`, `status`, `logs`, `report`, `paths`, `version`." },
    "001-FR-002": { text: "`interrogate` and `test` MUST NOT write to any disk. `wipe-test` MUST refuse a disk whose role is not `test-target`, and MUST require its serial number as confirmation." },
    "001-FR-003": { text: "Each disk is classified `system`, `removable-other` or `test-target` from the mount table." },
    "001-FR-004": { text: "The verdict is `reuse`, `reuse-with-caution`, `reuse-new-disk`, `retest-cooling` or `retire`, computed by a pure function from typed evidence." },
    "001-FR-005": { text: "Thermal limits derive from the CPU's Tjmax (setting, kernel `temp*_crit`, assumed 105 C for Ryzen mobile, else 100 C): freeze at Tjmax-10 after 10 s sustained, stop at Tjmax-3 after 30 s sustained, resume 12 C under the freeze limit. Drives are watched separately and never end a run." },
    "001-FR-006": { text: "A run stopped for heat reports memory and burn-in as \"not tested (stopped for heat)\" and throttle events as \"not measured\"." },
    "001-FR-007": { text: "Reports state what was not tested (Constitution VIII)." },
    "001-FR-008": { text: "Paths: `/etc/device-oat`, `/opt/device-oat`, `/var/device-oat`; `DEVICE_OAT_ROOT` re-roots them for tests." },
    "001-FR-009": { text: "Depth profiles: quick (about 5 min burn-in, one memory pass, 12 GiB disk sample), standard (30 min, two passes, per-disk cap, large disks sampled), thorough (2 h, four passes, long SMART)." },
  },
};
