# device-oat

**Device / hardware operational acceptance test controller.**
`device-oat` interrogates a machine, tests it, and certifies it for service (or says why not). It is meant to live **permanently on the device**, so you can ask a machine "are you healthy?" at any time, not just once when it is new.

> **Status: v0.10.** The whole cycle (installer stick, first-boot email, tests, verdict email, shutdown, local OpenTelemetry collector, osquery with ATC tables over the ledger, verdict rules as SQL) passed in Hyper-V (Gen 1 and Gen 2): power cuts, a 55-minute network cut, pulled disks and NICs, and reinstall safety cases. A physical 8 GB SanDisk stick was written from Windows and read back correctly on 2026-12-20; booting it on a server is not yet proven. **Not yet proven on real hardware:** USB boot, temperature sensors, SMART, real DIMM/PCI loss detection, Secure Boot (turn it **off** for now), the AMD freeze workaround, and mail reaching an inbox. The stick keeps your mail key in `device-oat/mail.conf` until you erase it; the installed machine removes its own copy when the run ends.

## What it does

| Command | What it does | Writes to disks? |
|---|---|---|
| `device-oat interrogate` | Read-only inventory and health check: machine, CPU, RAM, network, temperatures, every disk with its role and SMART health, kernel errors. Prints a verdict and can email it. | never |
| `device-oat test [--depth quick\|standard\|thorough]` | Memory, CPU and disk read tests with heat protection and live progress.  | never |
| `device-oat wipe-test <disk> --confirm <serial>` | Erase and write-verify a **spare** disk. Refuses the disk the system runs from and the installer stick.  | only that disk |
| `device-oat sql "select ..."` | Query the ledger (`oat_runs`, `oat_findings`, `oat_components`, `oat_emails`, `oat_flight`) as JSON. One read-only SELECT. | no |
| `device-oat rules` | Verdict rules as SQL; rows appear only for what is wrong. | no |
| `sudo device-oat drift` | Compare the machine's parts now with the list accepted at the last good verdict (memory modules, PCI, USB, network, disks). | no |
| `device-oat status` | The latest run, in brief. | no |
| `device-oat report [run-id]` | Print a saved report. | no |
| `device-oat paths` | Where configuration, code and state live. | no |

### Verdicts

`REUSE`, `REUSE WITH CAUTION`, `REUSE NEW DISK` (the machine is fine, the disks are not), `RETEST COOLING` (the tests were stopped for heat; fix cooling and run again) and `RETIRE` (memory or CPU failure, machine-check errors).
A report always says what was **not** tested. A test that did not run, was stopped for heat, or is out of scope is never shown as passed or failed.

### Thermal protection

Limits come from the chip's own maximum temperature (Tjmax): the kernel's value when it reports one, 105 C assumed for Ryzen mobile parts, otherwise 100 C.
The tests freeze when the CPU stays at or above Tjmax-10 for 10 seconds, resume once it is 12 C under that, and stop when it stays at or above Tjmax-3 for 30 seconds. A single hot reading does nothing. Drives are watched separately (default warning at 70 C); a hot drive pauses the tests but never ends a run.

## Where things live on a device

```
/etc/device-oat/     configuration: device-oat.json, mail.conf (mode 0600), otelcol.yaml
/opt/device-oat/     code and binaries: bin/device-oat
/var/device-oat/     state: runs/<run-id>/ (report.json, report.txt), otel/, reports/
```
Set `DEVICE_OAT_ROOT=/some/dir` to re-root all of these (used by the tests).

## Making the stick (the normal way)

You need: a USB stick of 8 GB or more (use a known brand; cheap unbranded sticks fail), a Linux machine to build the image (Debian 13 or Ubuntu 24.04+, 8 GB free, internet), and either Windows 10/11 or Linux to write it.

1. **Get a mail key** (optional but strongly recommended; without it nothing can email you): copy `deploy/mail.conf.example` to `mail.conf` and fill it in (see [Email](#email)).
2. **Build the image** on Linux:
   ```sh
   sudo apt install git live-build xorriso squashfs-tools mtools syslinux dosfstools curl unzip openssl
   curl -fsSL https://bun.sh/install | bash; export PATH="$HOME/.bun/bin:$PATH"        # Bun 1.4+ (the PATH line matters: sudo does not see ~/.bun otherwise)
   git clone https://github.com/intellectual-frontiers/device-oat && cd device-oat
   sudo -E env PATH="$PATH" ./image/build.sh        # about 20 minutes; writes out/device-oat.img and its .sha256
   ```
3. **Write the stick** (this ERASES the stick). Both scripts list the USB disks and change nothing until you add `-Apply` / `--apply`; they refuse anything that is not a single USB disk of 4 to 256 GB.
   - Windows, elevated PowerShell: `.\deploy\write-stick.ps1 -Image .\out\device-oat.img` (look at the list), then `.\deploy\write-stick.ps1 -Image .\out\device-oat.img -DiskNumber N -Apply -MailConf .\mail.conf`
   - Linux: `sudo ./deploy/write-stick.sh out/device-oat.img /dev/sdX --apply --mail-conf mail.conf`
4. Check that the stick has a folder `device-oat` containing `mail.conf`.

## Using the stick on a machine

1. Plug the stick into the machine, connect the network cable (DHCP), and power on. Open the boot menu (usually F12, F10 or Esc) and pick the USB stick (UEFI entry preferred).
2. In the menu, **do nothing** (on some legacy-BIOS machines the stick sits on a plain boot splash for 2 to 3 minutes before the installer screen appears; this is normal, wait): in 10 seconds the first entry runs. If the screen stays blank or freezes, reboot and choose *SAFE GRAPHICS*; if the box hangs when idle on an AMD CPU, choose *AMD FREEZE WORKAROUND*; if the keyboard does not respond, *COMPATIBILITY*.
   *INTERROGATE only* reads the machine and emails the result without installing or erasing anything.
3. The installer picks the **first internal disk** (never the stick, never a USB disk). A disk holding a finished device-oat install, or a machine with several internal disks, needs you to **type ERASE**. A disk with other data gets a **60 second countdown (any key cancels and runs a read-only interrogate)**; an empty disk gets 15 seconds. With no console it never erases. If there is no usable internal disk it says why (cable, BIOS storage mode, too small) and emails you; this is not yet a hardware verdict.
4. The machine reboots once into the installed system (UEFI: automatically from the new disk; legacy BIOS: if it shows "installed N minutes ago, remove the stick", unplug the stick). **No login is needed.** This first start proves the disk boots and the network works.
5. It emails **`READY TO TRIAGE`** and switches itself off. The screen says in large words: *remove the USB stick, then press the power button*. The email gives the same steps, a block to paste into Claude so an assistant can watch the tests over SSH, the same commands for a human, and what each later email means. If the email never arrives, the machine did not get that far: look at the screen, or see [Troubleshooting](#troubleshooting).
   Optional AI watch account: put a **public** key in `device-oat/watch.pub` on the stick (`write-stick.ps1 -WatchKey key.pub` or `write-stick.sh --watch-key key.pub`). The installed machine then has a key-only, no-sudo account `s-device-oat` that can run only `device-oat status|logs|report|rules` and `uptime`. Without the key the email says so and gives only the human steps.
6. Pull the stick and press power. The tests start by themselves, a **`TRIAGE STARTED`** email states the current address, then `PROGRESS` every 30 minutes and finally the verdict, after which the machine powers off. The tests run (standard depth is about an hour) and the screen shows progress and temperatures. You can watch over SSH from any computer on a private network:
   ```sh
   ssh snshah@<address from the email>      # first password: changeme; you must change it, the tests keep running
   device-oat status        # where the run is
   device-oat logs -f       # live messages (collector and controller)
   device-oat report        # the verdict so far
   curl http://<address>:9464/metrics   # Prometheus metrics
   ```
7. At the end the verdict is emailed (the email is retried until the mail service accepts it), the mail key is deleted from the machine, and it **powers off**. A power-off means done; the verdict is in the email and in `/var/device-oat/runs/<run-id>/report.txt` on the machine.

Default account on every installed machine: user `snshah`, password `changeme`, expired (must be changed at first login). SSH accepts only private-network addresses (10/8, 172.16/12, 192.168/16, link-local); everything else is dropped by the firewall. **Change the password when you first log in.**

### Troubleshooting

- **No first email**: no network address (cable, DHCP), no `mail.conf`, or the machine froze before the first boot finished. The screen shows the last state; after a crash the next boot emails `CRASHED during <step>` with the last heartbeat time.
- **Rerunning later**: log in and run `sudo device-oat interrogate` (read-only, safe in service) or `sudo device-oat test` at any time. Evidence from every run stays in `/var/device-oat/runs`; the collector keeps logs, metrics and traces in `/var/device-oat/otel` (`logs.jsonl`, `metrics.jsonl`, `traces.jsonl`).
- **Machine freezes under load**: boot the stick with the *AMD FREEZE WORKAROUND* entry; check `device-oat logs` and `journalctl -b -1` after the reboot for what was last written.

## Install on a machine you already have (no stick)

You need Debian 13 (amd64), root, and [Bun](https://bun.sh) 1.4 or later to build.

```sh
apt install smartmontools nvme-cli dmidecode util-linux pciutils memtester stress-ng stressapptest fio
git clone https://github.com/intellectual-frontiers/device-oat && cd device-oat
bun install && bun run check          # type check and tests
sudo ./deploy/install.sh              # builds the binary and installs it under /opt, /etc and /var
sudo device-oat interrogate --no-email
```

## Email

Copy `deploy/mail.conf.example` to `/etc/device-oat/mail.conf`, fill in your values, and run `chmod 600` on it. Two transports are supported: the Cloudflare Email Service (`CF_ACCOUNT_ID`, `CF_API_TOKEN`) or SMTP (`SMTP_URL`, `SMTP_USER`, `SMTP_PASS`). **Never commit this file**; it is ignored by git. The key is never written to logs or telemetry.

## osquery

osquery 5.19 is installed on the stick and on every installed machine (pinned by version and sha256 in `image/build.sh`; the build stops if the hash differs). It is local only: no fleet, no extensions, no listening port. device-oat uses it for the parts list (memory modules, PCI, USB, network interfaces), and the old collectors remain as fallback. Everything osquery does not cover (SMART, memtester, fio, stress-ng, heat, wiping, email) stays with the dedicated tools.

Every run writes `/var/device-oat/ledger.db` (SQLite). osquery exposes it as tables, so on the machine you can ask questions in plain SQL:
```sh
osqueryi "select code, message from oat_findings where severity='fail'"
osqueryi "select at, step, load1, mem_free_mib from oat_flight order by at desc limit 6"   # the last minute before a freeze
device-oat sql "select verdict, started_at from oat_runs"
sudo device-oat drift                                                                              # has anyone changed the parts since acceptance?
device-oat rules                                                                              # verdict rules as SQL: rows appear only for what is wrong, each with a rerunnable query
```
Parts are recorded before, during and after the burn-in; a part that disappears is a `component-vanished` failure even if every stress tool passed. `osqueryd` writes its scheduled results to `/var/log/osquery/`, and the collector ingests them, so they appear in the same telemetry as everything else.

## Telemetry

Every run is recorded with OpenTelemetry: steps and tests as trace spans, temperatures and progress as metrics, messages as logs. The controller posts OTLP/HTTP to a local collector on `127.0.0.1:4318`; if the collector is not running, records are spooled to `/var/device-oat/otel/spool.jsonl` and nothing is lost. See [specs/002-telemetry](specs/002-telemetry/spec.md).

## Safety rules

1. `interrogate` and `test` never write to a disk.
2. `wipe-test` only touches a disk whose role is `test-target`, and only after you type that disk's serial number.
3. Disk roles come from the mount table: the disk holding `/` is `system`, the installer stick is `boot-media`, other USB disks are `removable-other`.

## Development

```sh
bun install
bun run check     # tsc --noEmit (TypeScript 7.1+) and bun test
bun run build     # compile a single binary to dist/device-oat
```
The code is strictly typed: sum types for the domain, branded primitives, exhaustive `switch`es, decoders for all external JSON, no `any`. See the [constitution](.specify/memory/constitution.md). Features are specified first with [GitHub Spec Kit](https://github.com/github/spec-kit) in [`specs/`](specs/).

## Roadmap

Done: osquery integration, verdict rules as SQL, ledger and flight recorder. Next: real-hardware validation (temperatures, USB boot, the 4X4 freeze), Secure Boot support, `wipe-test` verified wipes with nwipe-class tools, forwarding telemetry to a central collector.

Default first-login account on installed machines (spec 003): user `snshah`, password `changeme`, expired so it must be changed at first login.

## License
MIT
