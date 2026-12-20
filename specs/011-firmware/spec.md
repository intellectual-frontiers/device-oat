# 011 Firmware: detect, find the latest, update or explain

Owner request 2026-12-20: detect hardware and BIOS version, find the latest BIOS online, and either install it automatically or send a separate email saying it may be behind and how to update it. Every device with firmware should be on the latest version.

## Commands
- `device-oat firmware check`: read-only. Lists the BIOS (vendor, version, date, board) and every device fwupd knows (NVMe/SSD, NIC, GPU, Thunderbolt, docks, TPM...) with its current version and the newest release fwupd's LVFS catalogue offers. Exits 0 if everything is current, 3 if something is behind, 1 if the check could not run.
- `device-oat firmware ensure`: runs `check`, then decides per update:
  - **install** only when ALL safety gates pass: config `firmwareAutoUpdate` is `"install"` (default `"report"`) or a person typed `FLASH` on the console; AC power (no battery below 100 % discharging); fwupd marks the device updatable and not `needs-user-action`; EFI system partition mounted (for UEFI capsules); no test run active; the update is not a downgrade. A reboot is needed after a capsule: the command says so and never reboots by itself.
  - **report** otherwise: a separate email "FIRMWARE MAY BE BEHIND" in plain words: which device, current and newest version, why it was not installed, and exact steps.
- `firmware ensure` after a successful `firmware check` that found nothing sends nothing.

## Sources, in order
1. fwupd + LVFS (`fwupdmgr refresh`, `get-devices --json`, `get-updates --json`). Needs network and the `fwupd` package (in the image).
2. Fallback when LVFS has nothing for the BIOS: an age heuristic (BIOS date older than 2 years = "may be behind") and a vendor support link by manufacturer (Intel, Dell, HP, Lenovo, ASUS, Gigabyte, MSI, Minisforum, Beelink; others get a web-search link). Vendor pages are never scraped or flashed: the email tells a person where to look.

## Safety
- Never flashes without the gates above; never reboots; logs every decision (ledger finding `firmware-behind`, severity warn, never fail).
- Flashing cannot be tested in Hyper-V (no real firmware). Hyper-V tests cover parsing, gates, email text and the "nothing to do" path. Real flashing is untested until run on real hardware, with the report saying so.
- Planned, not built yet: a read-only firmware check inside `weekly`. Flashing never happens from cron.

## Status
Built: `firmware check|ensure [--flash]`, parser, gates, email, config `firmwareAutoUpdate`, unit tests, `fwupd` in the image. Not built: ledger findings `firmware-behind` / `firmware-unknown`, weekly hook. Not tested: any real flash, fwupd output on real hardware.

## Findings
`firmware-behind` (warn): at least one device has a newer release. `firmware-unknown` (info): BIOS older than 2 years and LVFS has no data.
