import type { Spec } from "../schema.ts";

export const spec009: Spec<never> = {
  number: "009",
  slug: "acceptance-vm",
  title: "Fast VM acceptance (`device-ops oat acceptance-vm`)",
  ownersWords: [{ date: "2026-12-20", words: "VM tests must be much faster; test only what a VM can really tell (functionality), keep physical tests for physical servers; shorten the dev / VM-test / real-test cycle." }],
  blocks: [
    {
      kind: "bullets",
      items: [
        "Runs only in a virtual machine (`systemd-detect-virt`); refuses on physical hardware (`--force` for development). Never gives a hardware verdict: every line says VM ACCEPTANCE, NOT A HARDWARE VERDICT, and the list of what was not tested is always printed.",
        "One compressed clock (x4) for waits; stand-ins of seconds instead of burn-in, memtester and fio, run through the REAL orchestrator, ledger, thermal watchdog and report code.",
        "Checks: services, remote-manageability gate, OpenTelemetry end to end (probe gauge to :4318 read back from :9464), mail durability against an SMTP sink inside the VM (relay down, queued, relay back, delivered; MIME attachments), ledger and verdict rules as SQL with an injected failure, crash recovery, heat governor against a software model of a cooler (good, weak, failing), `top` rendered as text at three sizes in three glyph sets, the s-device-oat allow-list, the bundle contains no secrets, mail key permissions, fault injection (SSH stopped must fail the gate; with `--no-system-faults` skipped).",
        "`--json` for machines; exit code 0/1; result saved in /var/device-oat/acceptance-vm.json.",
        "End to end on Hyper-V: `test/hyperv/e2e.ps1` reverts a clean VM of any Linux distribution to its checkpoint, copies an offline release folder, runs `device-ops install` and `ensure` twice, then asks device-query from the host with `psql` (schemas, refused tables, read only, wrong password).",
        "Later: crash mid-burn with a sysrq reboot and resume; Gen1 and Gen2 in parallel; trigger from a boot-menu entry.",
      ],
    },
  ],
  requirements: {
  },
};
