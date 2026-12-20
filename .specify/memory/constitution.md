# device-oat Constitution

device-oat is the **device/hardware operational acceptance test controller**: a permanent part of a machine that interrogates it, tests it, and certifies (or condemns) it for service. It is a standalone product. It is not part of any fleet repository and carries no fleet rules.

## Core Principles

### I. Permanent, on the device (NON-NEGOTIABLE)
The controller is installed on the device itself: configuration in `/etc/device-oat`, code and binaries in `/opt/device-oat`, state in `/var/device-oat`. It is not a one-shot live environment. A bootable installer stick only puts it there. Everything the controller needs at run time is on the device's own disk.

### II. Safe by default, destructive only on explicit confirmation
`interrogate` and `test` never erase or write to a disk. Only `wipe-test` writes, only to a disk that is `test-target`, never the disk holding the running system and never the installer stick, and only after the operator types that disk's serial number. The installer stick may erase its single chosen install disk, after a visible countdown that a key press cancels.

### III. Strongly typed, algebraic, no `any` (NON-NEGOTIABLE)
TypeScript 7.1 or later on Bun 1.4 or later, `strict` plus `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`. Domain concepts are sum types (discriminated unions) and branded primitives. Every `switch` over a union is exhaustive (`assertNever`). External data (JSON from smartctl, lsblk, config files) enters only through typed decoders. Fallible functions return `Result`, they do not throw across module boundaries. `any` and non-null assertions are forbidden.

### IV. Everything observable with OpenTelemetry
Every run, step, test and disk is a trace span; progress, temperatures and rates are metrics; messages are logs. A local OpenTelemetry Collector runs on the device and writes durably to disk, so a freeze or power cut loses almost nothing. Verdicts are computed from recorded evidence, so emails, screens and reports cannot disagree.

### V. Never silent, never blank
A person with no training can tell what is happening: plain-spoken progress, a changing colour when attention is needed, a countdown or update at least every second while waiting, and an email at the start, middle and end whenever the network allows. A failure says which step failed and why. "Bad hardware" is declared only for a disk fault or a crash, never because a cable was missing.

### VI. Test-first, specs before code
Features begin as GitHub Spec Kit specs, then plan, tasks and code. Pure logic (evaluation, thermal policy, decoding, parsing) has unit tests that run without hardware. Every feature is also verified on a real virtual machine (Hyper-V) by following the README as a person would: creating the stick, operating it, reading the result.

### VII. No secrets in the repository or in logs
The repository is public. The mail key lives only in `/etc/device-oat/mail.conf` (mode 0600) on a device or on a stick, never in an image, a log, a trace or an email. The one stated default credential is the first-login account `snshah` with the password `changeme`, expired so that it must be changed at first login.

### VIII. Honest reporting
A report states what was and was not tested. A test that did not run, was stopped for heat, or was out of scope is shown as such. It is never shown as passed or failed.

## Governance
This constitution wins over specs, plans and tasks. A change to it needs an explicit statement of why. Specs live in `specs/`, one folder per feature.

**Version**: 1.0.0 | **Ratified**: 2026-12-20
