# 014 Forensic logging on the installed machine

Owner (2026-12-21): every Linux host logs what it does so an agent can tell a power loss from a hang or a commanded shutdown; OTel-shaped, local first, forwarded when a collector answers; also SOC 2 evidence.

- The fleet module (`image/live/includes.chroot/opt/device-oat/forensics.sh`, copy of the fleet runbook) is applied in the installer's chroot: persistent journald (fsync 1 s), 10 s heartbeat, boot ledger (clean-stop / unclean-idle = power loss likely / unclean-busy = hang or overheat / panic-or-oops via pstore), clean-stop marker, 15 min osquery snapshots. Units are enabled explicitly (systemd is not running in the chroot).
- Skipped with `FCR_SKIP="F5 F7 F9"`: F5 (watchdog already set to 60 s by device-oat), F7 (device-oat's own collector forwards), F9 (no second account: the existing `s-device-oat` allow-list gets one more read-only word, `forensics`).
- Files live in `/var/lib/fcr-forensics/*.jsonl`. TODO: add them to the device-oat collector's filelog receiver and to `device-oat bundle`; auditd (F10) stays opt-in.
