import type { Spec } from "../schema.ts";

/** Requirement ids of spec 031. The spec must have exactly these. PLAN: nothing of it is built yet. */
export type Spec031Requirements =
  | "031-FR-001"
  | "031-FR-002"
  | "031-FR-003"
  | "031-FR-004"
  | "031-FR-005"
  | "031-FR-006"
  | "031-FR-007"
  | "031-FR-008"
  | "031-FR-009"
  | "031-FR-010"
  | "031-FR-011";

export const spec031: Spec<Spec031Requirements> = {
  number: "031",
  slug: "deployed-binary",
  title: "device-ops operates, device-oat tests, device-query serves one device",
  ownersWords: [
    { date: "2026-12-22", words: "Let's go with this design:\n\n* All your recommendations above except `whole-bench queries` are called \"fleet queries\".\n* Now we have a clean separation: (a) `device-query` is everything that you said and (b) `device-oat` repo stays the same name but has different duties:\n   * It assumes the operating system is already installed so there's no \"stick\" to create, that's just any Linux distro with SSHd running\n   * The one binary `device-oat` is deployed onto a server and then all of its commands are used to help do all the triage work.\n\n\nShow me the plan and next steps." },
  ],
  blocks: [
    { kind: "paragraph", text: "Three programs. `device-ops` does the operational work on a machine that is already installed: the account, the programs it needs, updates, logins. `device-oat` does the acceptance testing. `device-query` (agora, lib/device-query) is how everything is asked and watched through SQL. The heat governor, crash evidence and the typed erase confirmation protect the machine under test." },
    { kind: "paragraph", text: "Owner, 2026-12-22 (dec-58): `device-query` is for single device querying. The fleet is not part of it: it will be a separate PostgreSQL server on a central machine that uses foreign data wrappers to mount and query different devices. This spec therefore fixes only the device level, served by `device-pgdbp serve` on each box from its ledger and osquery: job, step, flight and finding views, the verdict explained by its rules, parts, boot forensics, the test depth that a device's boundaries require, and the job requests." },
    { kind: "paragraph", text: "Where SSH stays better: wipe, firmware flash, self-update, sudoers, adoption, uninstall and everything that needs a TTY or root, or that can lose data or change who can log in. The test: does it produce evidence (SQL) or does it change the machine (SSH)?" },
    { kind: "paragraph", text: "Main risks: nothing here starts a bare machine, which is any installer's job; the ledger contract is a promise to two programs, so its version is checked on both sides." },
  ],
  requirements: {
    "031-FR-001": { text: "Premise (owner, 2026-12-22): the operating system is already installed; the machine is any Linux distribution with sshd running. Two programs are deployed onto it, `device-ops` (every operational task) and `device-oat` (every acceptance test), both released from this repository (owner, 2026-12-23, dec-61). `wipe-test` erases only a spare disk and asks for its typed serial number." },
    "031-FR-002": { text: "Deploy: `device-ops` is copied to the box (`scp`) and `device-ops install`, run with sudo, creates the account `s-device-ops`, its XDG directories, the one sudoers file that pins the binary's sha256 (spec 029 FR-007) and lingering, and then runs `device-ops ensure`. It can be run again with no change when nothing differs. `device-ops uninstall` removes exactly what `install` made in the account." },
    "031-FR-003": { text: "Names and accounts: the repository and the operations program are `device-ops`, the acceptance test program is `device-oat`, the query program is `device-pgdbp` of `device-query`. There is one account, `s-device-ops`; configuration is typed TypeScript in `~/.config/device-ops/<X>.ts` of that account." },
    "031-FR-004": { text: "The ledger is the only contract between `device-oat` and `device-query`: a SQLite file whose `PRAGMA user_version` is the version of the contract and whose tables are `oat_*`. `device-oat` never imports code of `device-query` and `device-query` never imports code of `device-oat`; a reader refuses a ledger newer than it knows, with a message that says so. Evidence is written by `device-oat` alone; `device-query` opens the ledger read only." },
    "031-FR-005": { text: "Ledger contract version 2 gives device-query what it reads: the runs and their steps, the flight record (a sample every ten seconds), findings, the verdict rules as data with the result of each rule for each run (so that `verdict_why` is a view), the parts of the machine before, during and after, and boot records with the last heartbeat and whether the shutdown was clean." },
    "031-FR-006": { text: "Job requests (owner's card, 2026-12-22, dec-57): a database of its own, `requests.db`, with one append-only table `job_request`, owned by `s-device-oat`, holds the requests that the role `operator` of `device-query` inserts and does nothing else; a supervisor user unit reads it and starts the job. The kinds are a closed list: interrogate, fast burn-in, smart-short, comply and firmware-check; the wipe, an update, an adoption, the sudoers file and everything that needs root or a TTY are never a kind. A request has an id (a second request with the same id is the same request), a requested time and a requester; its start, its end and its refusal are written to the ledger, so that SQL shows what was asked and what became of it." },
    "031-FR-007": { text: "Headless: every command works with no TTY and prints a result a program can read (`--json` where it prints more than a line) and an exit code that says what happened; `top` and every screen are optional views over the same state, and a job started by SSH, by a timer or by a request looks the same in the ledger." },
    "031-FR-008": { text: "The code holds only what runs on an installed machine. Interrogate, test, soak, comply, forensics, logins, status, the ledger, the heat governor, install and self-update are the commands; there is no image, installer script, first-boot or release-the-machine flow." },
    "031-FR-009": { text: "A release is a tag `vX.Y.Z` of this repository and carries `device-ops-<version>-linux-x64`, `device-oat-<version>-linux-x64`, `device-pgdbp-<version>-linux-x64` (the binary of `device-query`, built from `lib/device-query` of the agora repository) and `SHA256SUMS`. One release holds all three, so `device-ops ensure` of a version finds the matching others." },
    "031-FR-010": { text: "`device-ops ensure` (a root verb of the sudo list as well) discovers what is on the machine and acts on what it finds, in this order. Osquery, the OpenTelemetry collector and otel-tui: an existing one (at its usual places or on the PATH) is used where it is; a missing one is installed the way the distribution installs software, in the default place for it: its own package (`.deb` with apt, `.rpm` with dnf or zypper), which puts osquery in `/opt/osquery` and the collector in `/usr/bin`, or, where there is no such package manager, its plain archive (`/opt/osquery`, `/usr/local/bin`). Every file is accepted only with its pinned sha256 (`model/pins.ts` and `src/install/tools.ts`), and a service that a package starts and that would clash with the units of device-ops is stopped. Device-query: `/opt/device-query/bin/device-pgdbp` and `/opt/device-query/VERSION` are installed, or upgraded when older than this release, from the release asset, accepted only with the digest GitHub publishes. Device-oat: installed or upgraded into the home of the account from the same release the same way. Last, it looks again at where each program is and writes the user units for those paths (the collector, device-query on 127.0.0.1:5433, the login watch, and timers for the weekly check and the daily compliance run) and starts them. The programs it installs stay when the account is uninstalled." },
    "031-FR-011": { text: "Nothing in `device-ops` or `device-oat` is specific to one distribution. Packages are installed and upgraded with the package manager the machine has (apt, dnf, zypper or pacman, `src/install/pkgmgr.ts`); a reboot is reported as needed from `/run/reboot-required` or `needs-restarting`; units are systemd units; the programs are statically bundled binaries. A machine without systemd or without one of those package managers is outside what is supported." },
  },
};
