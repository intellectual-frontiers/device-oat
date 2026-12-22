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
  | "031-FR-008";

export const spec031: Spec<Spec031Requirements> = {
  number: "031",
  slug: "deployed-binary",
  title: "device-oat is one binary deployed onto any Linux machine; the stick is retired; device-query serves one device (PLAN)",
  ownersWords: [
    { date: "2026-12-22", words: "Let's go with this design:\n\n* All your recommendations above except `whole-bench queries` are called \"fleet queries\".\n* Now we have a clean separation: (a) `device-query` is everything that you said and (b) `device-oat` repo stays the same name but has different duties:\n   * It assumes the operating system is already installed so there's no \"stick\" to create, that's just any Linux distro with SSHd running\n   * The one binary `device-oat` is deployed onto a server and then all of its commands are used to help do all the triage work.\n\n\nShow me the plan and next steps." },
  ],
  blocks: [
    { kind: "paragraph", text: "Plan. It reshapes the product after the owner's design of 2026-12-22: `device-oat` does triage on a machine that is already installed, and `device-query` (agora, lib/device-query) is how everything is asked and watched through SQL. The stick, which was the first shape of this product, is retired; what it taught stays (heat governor, crash evidence, the typed erase confirmation)." },
    { kind: "paragraph", text: "Owner, 2026-12-22 (dec-58): `device-query` is for single device querying. The fleet is not part of it: it will be a separate PostgreSQL server on a central machine that uses foreign data wrappers to mount and query different devices. This spec therefore fixes only the device level, served by `device-pgdbp serve` on each box from its ledger and osquery: job, step, flight and finding views, the verdict explained by its rules, parts, boot forensics, the test depth that a device's boundaries require, and the job requests." },
    { kind: "paragraph", text: "Where SSH stays better: wipe, firmware flash, self-update, sudoers, adoption, uninstall and everything that needs a TTY or root, or that can lose data or change who can log in. The test: does it produce evidence (SQL) or does it change the machine (SSH)?" },
    { kind: "paragraph", text: "Main risks: retiring the stick removes the only way to start from a bare machine, which is now someone else's job (any installer); a box in the field that was installed by a stick keeps working, as it already has the binary, the account and the ledger; the ledger contract is a promise to two programs, so its version is checked on both sides." },
  ],
  requirements: {
    "031-FR-001": { text: "Premise (owner, 2026-12-22): `device-oat` assumes the operating system is already installed. There is no stick, installer, live image, first-boot or release-the-machine flow: the machine is any Linux distribution with sshd running. One compiled binary, `device-oat`, is deployed onto it and all of its commands do the triage work. Specs 003, 006, 016 and 019 and the whole-disk wipe of spec 010 are retired with their code (FR-008); the per-disk `wipe-test`, with its typed serial confirmation, stays." },
    "031-FR-002": { text: "Deploy: the binary is copied to the box (`scp`) and `device-oat install`, run with sudo, makes the box ready and can be run again with no change when nothing differs: it creates the account `s-device-oat` and its XDG directories, the one sudoers file that pins the binary's sha256 (spec 029 FR-014), the user units and timers, and says what it did. `device-oat uninstall` removes exactly what `install` made. Nothing is placed outside the home of `s-device-oat` except the root-side set of spec 029 FR-012, without its second account." },
    "031-FR-003": { text: "Names and accounts: the repository, the binary and the account keep the name `device-oat`; there is ONE account, `s-device-oat`, in place of the `s-device-ops` and `s-device-oat` of specs 024 and 029; configuration is typed TypeScript in `~/.config/device-oat/<X>.ts` of that account. Wherever specs 024, 025, 027 and 029 say `device-ops` or `s-device-ops`, read `device-oat` and `s-device-oat`. The rename, the two asset names and the release plan of spec 029 (FR-001 to FR-004, FR-009, FR-010) are retired." },
    "031-FR-004": { text: "The ledger is the only contract between `device-oat` and `device-query`: a SQLite file whose `PRAGMA user_version` is the version of the contract and whose tables are `oat_*`. `device-oat` never imports code of `device-query` and `device-query` never imports code of `device-oat`; a reader refuses a ledger newer than it knows, with a message that says so. Evidence is written by `device-oat` alone; `device-query` opens the ledger read only." },
    "031-FR-005": { text: "Ledger contract version 2 gives device-query what it reads: the runs and their steps, the flight record (a sample every ten seconds), findings, the verdict rules as data with the result of each rule for each run (so that `verdict_why` is a view), the parts of the machine before, during and after, and boot records with the last heartbeat and whether the shutdown was clean. A box whose ledger is of version 1 is migrated by `device-oat install`, and nothing is lost." },
    "031-FR-006": { text: "Job requests (owner's card, 2026-12-22, dec-57): a database of its own, `requests.db`, with one append-only table `job_request`, owned by `s-device-oat`, holds the requests that the role `operator` of `device-query` inserts and does nothing else; a supervisor user unit reads it and starts the job. The kinds are a closed list: interrogate, fast burn-in, smart-short, comply and firmware-check; the wipe, an update, an adoption, the sudoers file and everything that needs root or a TTY are never a kind. A request has an id (a second request with the same id is the same request), a requested time and a requester; its start, its end and its refusal are written to the ledger, so that SQL shows what was asked and what became of it." },
    "031-FR-007": { text: "Headless: every command works with no TTY and prints a result a program can read (`--json` where it prints more than a line) and an exit code that says what happened; `top` and every screen are optional views over the same state, and a job started by SSH, by a timer or by a request looks the same in the ledger." },
    "031-FR-008": { text: "What leaves the code, in small commits with the gate green at each: `image/`, `deploy/write-stick.ps1` and `deploy/write-stick.sh`; the commands `firstboot`, `plan-install`, `wipe-disks` and the normal-boot hook, with `src/install/plan.ts` and their tests; the mail texts of the stick flow; the disk of the stick as a source in the pins. The command `install` is rewritten as FR-002. Interrogate, test, soak, comply, forensics, logins, status, the ledger, the heat governor and self-update stay." },
  },
};
