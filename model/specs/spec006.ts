import type { Spec } from "../schema.ts";

export const spec006: Spec<never> = {
  number: "006",
  slug: "ready-then-triage",
  title: "Ready, then triage (RETIRED by spec 031)",
  ownersWords: [{ date: "2026-12-20", words: "The stick experience was poor. After the install, send an email that the machine is ready to be triaged, shut down, and give complete instructions: how to turn it on and how to give an AI assistant a prompt to watch progress over SSH." }],
  blocks: [
    { kind: "paragraph", text: "RETIRED by spec 031 (owner, 2026-12-22): device-oat assumes an installed operating system, so there is no stick. This text stays as the record." },
    { kind: "heading", text: "Flow" },
    {
      kind: "numbered",
      items: [
        "Stick installs, reboots once into the installed disk (proves boot and network).",
        "First boot of the installed system emails READY TO TRIAGE and powers off. No tests yet. Screen: remove the stick, then press power.",
        "Next power-on: TRIAGE STARTED email (current address), tests, PROGRESS, verdict, power off.",
        "A stick left in must not strand the user: the installer never erases a finished device-oat disk without typed ERASE and powers off instead.",
      ],
    },
    { kind: "heading", text: "READY email (plain words, in order)" },
    { kind: "paragraph", text: "what happened; do this now; one paste-able block for an AI (machine name, serial, MAC, last IP, how to find it, exact ssh command, read-only commands, check interval, alert rules, finish rule); the same commands for a human; what each later email means. No passwords or keys." },
    { kind: "heading", text: "Watch account" },
    { kind: "paragraph", text: "`s-device-oat`: key only, from `device-oat/watch.pub` on the stick (absent: no account, email says so), no sudo, sshd ForceCommand `oat-watch` allows only `device-oat status|logs|report|rules` and `uptime`. Human account `snshah` is unchanged." },
    { kind: "heading", text: "Acceptance" },
    { kind: "paragraph", text: "Unit test of the email text; wrapper rejects anything else; Hyper-V run following the README, including pasting the emailed prompt." },
    { kind: "heading", text: "Remote manageability (owner 2026-12-20: a machine that cannot be managed remotely is useless, so it fails triage)" },
    {
      kind: "bullets",
      items: [
        "Account is `s-device-oat` (service account), key only, no sudo, ForceCommand allow-list: `device-oat status [--json]`, `bundle`, `logs`, `report`, `rules`, `uptime`.",
        "Gate (installed machines, in every test run): FAIL `not-remotely-manageable` when there is no IPv4 address or default route, nothing listens on 22, the firewall lacks SSH, DNS fails, or no email was ever delivered. WARN `remote-degraded` for unsynchronised clock, collector or metrics down, no AI-watch account, no hardware watchdog, and **REMOTE ACCESS NOT PROVEN** when the journal holds no successful SSH login (s-device-oat or snshah). A warning prevents a clean REUSE verdict.",
        "Name: avahi advertises `<host>.local`; the email carries the SSH host-key fingerprint and the prompt tells the AI to verify it.",
        "Freezes: `kernel.panic=20`, panic on oops and soft lockup, persistent journal, watchdog reported.",
        "`device-oat bundle` streams reports, logs, ledger, journal, dmesg and a metrics snapshot as tar.gz (no mail.conf).",
        "Deferred: NIC-link drop and SSH-under-load probes during burn-in, a self-performed warm reboot proof, Wake-on-LAN/BMC detection (information only until the owner says whether remote power-on is required).",
      ],
    },
    { kind: "heading", text: "Honesty about the install (owner, 2026-12-20)" },
    { kind: "paragraph", text: "The install copies a prebuilt Debian 13 image from the stick and only quick-formats the disk; old data is not securely wiped. The installer screen, INSTALL STARTED, INSTALL FINISHED and READY TO TRIAGE must say so in plain words, so nobody assumes a from-scratch install or a secure erase. A complete wipe is spec 010 (stick entry WIPE)." },
  ],
  requirements: {
  },
};
