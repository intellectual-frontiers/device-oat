# 006 Ready, then triage

Owner (2026-12-20): the stick experience was poor. After the install, send an email that the machine is ready to be triaged, shut down, and give complete instructions: how to turn it on and how to give an AI assistant a prompt to watch progress over SSH.

## Flow
1. Stick installs, reboots once into the installed disk (proves boot and network).
2. First boot of the installed system emails READY TO TRIAGE and powers off. No tests yet. Screen: remove the stick, then press power.
3. Next power-on: TRIAGE STARTED email (current address), tests, PROGRESS, verdict, power off.
4. A stick left in must not strand the user: the installer never erases a finished device-oat disk without typed ERASE and powers off instead.

## READY email (plain words, in order)
what happened; do this now; one paste-able block for an AI (machine name, serial, MAC, last IP, how to find it, exact ssh command, read-only commands, check interval, alert rules, finish rule); the same commands for a human; what each later email means. No passwords or keys.

## Watch account
`s-device-oat`: key only, from `device-oat/watch.pub` on the stick (absent: no account, email says so), no sudo, sshd ForceCommand `oat-watch` allows only `device-oat status|logs|report|rules` and `uptime`. Human account `snshah` is unchanged.

## Acceptance
Unit test of the email text; wrapper rejects anything else; Hyper-V run following the README, including pasting the emailed prompt.

## Remote manageability (owner 2026-12-20: a machine that cannot be managed remotely is useless, so it fails triage)
- Account is `s-device-oat` (service account), key only, no sudo, ForceCommand allow-list: `device-oat status [--json]`, `bundle`, `logs`, `report`, `rules`, `uptime`.
- Gate (installed machines, in every test run): FAIL `not-remotely-manageable` when there is no IPv4 address or default route, nothing listens on 22, the firewall lacks SSH, DNS fails, or no email was ever delivered. WARN `remote-degraded` for unsynchronised clock, collector or metrics down, no AI-watch account, no hardware watchdog, and **REMOTE ACCESS NOT PROVEN** when the journal holds no successful SSH login (s-device-oat or snshah). A warning prevents a clean REUSE verdict.
- Name: avahi advertises `<host>.local`; the email carries the SSH host-key fingerprint and the prompt tells the AI to verify it.
- Freezes: `kernel.panic=20`, panic on oops and soft lockup, persistent journal, watchdog reported.
- `device-oat bundle` streams reports, logs, ledger, journal, dmesg and a metrics snapshot as tar.gz (no mail.conf).
- Deferred: NIC-link drop and SSH-under-load probes during burn-in, a self-performed warm reboot proof, Wake-on-LAN/BMC detection (information only until the owner says whether remote power-on is required).


## Honesty about the install (owner, 2026-12-20)
The install copies a prebuilt Debian 13 image from the stick and only quick-formats the disk; old data is not securely wiped. The installer screen, INSTALL STARTED, INSTALL FINISHED and READY TO TRIAGE must say so in plain words, so nobody assumes a from-scratch install or a secure erase. A complete wipe is spec 010 (stick entry WIPE).
