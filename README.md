# device-oat

**Device / hardware operational acceptance test controller.**
`device-oat` interrogates a machine, tests it, and certifies it for service (or says why not). It is meant to live **permanently on the device**, so you can ask a machine "are you healthy?" at any time, not just once when it is new.

> **Status: early (v0.1.0).** `interrogate`, `report`, `status` and the whole evaluation core work and are tested. The `test` and `wipe-test` runners, the OpenTelemetry collector packaging and the installer stick are being built; see [Roadmap](#roadmap). Nothing here has been run on real hardware yet.

## What it does

| Command | What it does | Writes to disks? |
|---|---|---|
| `device-oat interrogate` | Read-only inventory and health check: machine, CPU, RAM, network, temperatures, every disk with its role and SMART health, kernel errors. Prints a verdict and can email it. | never |
| `device-oat test [--depth quick\|standard\|thorough]` | Memory, CPU and disk read tests with heat protection and live progress. *(in progress)* | never |
| `device-oat wipe-test <disk> --confirm <serial>` | Erase and write-verify a **spare** disk. Refuses the disk the system runs from and the installer stick. *(in progress)* | only that disk |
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

## Install on a machine you already have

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

1. `test` and `wipe-test` runners (spec 001).
2. OpenTelemetry collector packaging and `logs -f` (spec 002).
3. Install-first installer stick: boots, installs Debian 13 and device-oat on the first internal disk, emails on first boot with SSH instructions, tests, emails the verdict and shuts down (spec 003).
4. Crash evidence, hardware watchdog and resume (spec 004).

Default first-login account on installed machines (spec 003): user `snshah`, password `changeme`, expired so it must be changed at first login.

## License
MIT
