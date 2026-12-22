import type { Article, Capability, Constitution } from "./schema.ts";

export const constitution: Constitution = {
  title: "device-oat Constitution",
  intro:
    "device-oat is the **device/hardware operational acceptance test controller**: a permanent part of a machine that interrogates it, tests it, and certifies (or condemns) it for service. It is a standalone product. It is not part of any fleet repository and carries no fleet rules.",
  version: "2.0.0",
  ratified: "2026-12-20",
  amended: "2026-12-22",
  governance:
    "This constitution wins over specs, plans and tasks. It is typed data in `model/constitution.ts`; `.specify/memory/constitution.md` is generated from it by `bun run gen` and is never edited by hand. A change to it needs an explicit statement of why, recorded as a decision in `model/decisions.ts`.",
};

export const articles: readonly Article[] = [
  {
    id: "art-permanent",
    title: "Permanent, on the device (NON-NEGOTIABLE)",
    words:
      "The controller is installed on the device itself: configuration in `/etc/device-oat`, code and binaries in `/opt/device-oat`, state in `/var/device-oat`. It is not a one-shot live environment. A bootable installer stick only puts it there. Everything the controller needs at run time is on the device's own disk.",
    adopted: "2026-12-20",
    scope: ["device", "images"],
    checks: [{ kind: "command", run: "bun test test/install.test.ts" }],
  },
  {
    id: "art-safe-by-default",
    title: "Safe by default, destructive only on explicit confirmation",
    words:
      "`interrogate` and `test` never erase or write to a disk. Only `wipe-test` writes, only to a disk that is `test-target`, never the disk holding the running system and never the installer stick, and only after the operator types that disk's serial number. The installer stick may erase its single chosen install disk, after a visible countdown that a key press cancels.",
    adopted: "2026-12-20",
    scope: ["device"],
    checks: [{ kind: "command", run: "bun test test/wipe.test.ts" }],
  },
  {
    id: "art-observable",
    title: "Everything observable with OpenTelemetry",
    words:
      "Every run, step, test and disk is a trace span; progress, temperatures and rates are metrics; messages are logs. A local OpenTelemetry Collector runs on the device and writes durably to disk, so a freeze or power cut loses almost nothing. Verdicts are computed from recorded evidence, so emails, screens and reports cannot disagree.",
    adopted: "2026-12-20",
    scope: ["device"],
    checks: [
      { kind: "command", run: "bun test test/verdict.test.ts" },
      { kind: "unbuilt", what: "a check that every command emits spans, metrics and logs" },
    ],
  },
  {
    id: "art-sql-first",
    title: "Open core, SQL first",
    words: "we want an open source-core, opinionated SQL-first approach to make forensics, diagnostics, compliance evidence, operations, etc. well understood so that any customers that use a similar approach would have their own servers, software, etc. that we could query and operate with our fleet operations command center in the future.",
    adopted: "2026-12-22",
    scope: ["device"],
    checks: [
      { kind: "command", run: "bun test test/ontology.test.ts" },
      { kind: "unbuilt", what: "the portable table names: ledger tables renamed from oat_* to device_oat_*, plus device_ops_* and otel_* (spec 026 FR-004)" },
    ],
  },
  {
    id: "art-never-silent",
    title: "Never silent, never blank",
    words:
      "A person with no training can tell what is happening: plain-spoken progress, a changing colour when attention is needed, a countdown or update at least every second while waiting, and an email at the start, middle and end whenever the network allows. A failure says which step failed and why. \"Bad hardware\" is declared only for a disk fault or a crash, never because a cable was missing.",
    adopted: "2026-12-20",
    scope: ["device"],
    checks: [{ kind: "command", run: "bun test test/top.test.ts test/hardening.test.ts" }],
  },
  {
    id: "art-test-first",
    title: "Test-first, specs before code",
    words:
      "Features begin as GitHub Spec Kit specs, then plan, tasks and code. Pure logic (evaluation, thermal policy, decoding, parsing) has unit tests that run without hardware. Every feature is also verified on a real virtual machine (Hyper-V) by following the README as a person would: creating the stick, operating it, reading the result.",
    adopted: "2026-12-20",
    scope: ["specs", "repo"],
    checks: [
      { kind: "command", run: "bun run test" },
      { kind: "capability", capability: "cap-4" },
      { kind: "reason", why: "The Hyper-V run follows the README by hand on a real VM; no tool can prove a person did it." },
    ],
  },
  {
    id: "art-no-secrets",
    title: "No secrets in the repository or in logs",
    words:
      "The repository is public. The mail key lives only in `/etc/device-oat/mail.conf` (mode 0600) on a device or on a stick, never in an image, a log, a trace or an email. The one stated default credential is the first-login account `snshah` with the password `changeme`, expired so that it must be changed at first login. One exception, allowed by the owner on 2026-12-22 (dec-47): the ADOPT ME email may carry a single-use, expiring adopt key that opens one door (the `adopt` verb) on that one box; it is stored redacted everywhere else (spec 027).",
    adopted: "2026-12-20",
    scope: ["repo", "images"],
    checks: [{ kind: "command", run: "bun test test/hardening.test.ts" }],
  },
  {
    id: "art-honest-reporting",
    title: "Honest reporting",
    words:
      "A report states what was and was not tested. A test that did not run, was stopped for heat, or was out of scope is shown as such. It is never shown as passed or failed.",
    adopted: "2026-12-20",
    scope: ["device"],
    checks: [{ kind: "command", run: "bun test test/verdict.test.ts" }],
  },
  {
    id: "art-language",
    title: "Language",
    words:
      "Everything that is not natural language is algebraically strongly typed, erasable TypeScript 7.1 or later. Every variant is a sum type discriminated by a literal kind, every switch over one is exhaustive and ends in never, identifiers are branded, input is decoded from unknown once, and errors are values. No any, no `as` outside decoders, no non-null assertions, no ts-ignore. Prose is only for wording of principles, guides a person reads, and published works.",
    adopted: "2026-12-21",
    scope: ["all-code"],
    checks: [
      { kind: "command", run: "bun run typecheck" },
      { kind: "command", run: "bun run lint" },
      { kind: "unbuilt", what: "a check that every switch over a union is exhaustive and ends in never" },
    ],
  },
  {
    id: "art-runtime",
    title: "Runtime",
    words:
      "Bun 1.5 or later with `$` shell commands is the daily runtime of every command, check and test. Code reaches the host only through web standards and node: built-ins behind one runtime port, and a lint rule forbids direct use of Bun APIs outside that port. The test command runs on Bun alone unless I name `--runtime node`.",
    adopted: "2026-12-21",
    scope: ["runtime", "all-code"],
    checks: [
      { kind: "command", run: "bun run test" },
      { kind: "command", run: "bun run lint" },
      { kind: "command", run: "bun run engines" },
    ],
  },
  {
    id: "art-compiler",
    title: "Compiler",
    words:
      "Keep the base tsconfig at its strictest (strict, exactOptionalPropertyTypes, noUncheckedIndexedAccess, erasableSyntaxOnly, verbatimModuleSyntax and the rest) and never loosen a flag.",
    adopted: "2026-12-21",
    scope: ["compiler"],
    checks: [
      { kind: "command", run: "bun run typecheck" },
      { kind: "command", run: "bun run ratchet" },
      { kind: "capability", capability: "cap-1" },
    ],
  },
  {
    id: "art-drift",
    title: "Drift is prevented by proof, then by types, then by tripwires",
    words:
      "Prove what can be proved. Where nothing can prove a fact, it is a spec written as algebraically strongly typed TypeScript, never prose. Build these, one small change each, in this order, each with its own check that is baselined where it finds old work.",
    adopted: "2026-12-21",
    scope: ["all-code", "specs", "repo"],
    checks: [
      { kind: "capability", capability: "cap-1" },
      { kind: "capability", capability: "cap-2" },
      { kind: "capability", capability: "cap-3" },
      { kind: "capability", capability: "cap-4" },
      { kind: "capability", capability: "cap-5" },
      { kind: "capability", capability: "cap-6" },
      { kind: "capability", capability: "cap-7" },
      { kind: "capability", capability: "cap-8" },
    ],
  },
  {
    id: "art-facts",
    title: "Where the facts live",
    words:
      "Anything another agent or session would need goes into the constitution, ontology or specs in the same piece of work, never into an agent's working memory or chat. Generated guides and READMEs state what is true now, with no history.",
    adopted: "2026-12-21",
    scope: ["repo", "docs"],
    checks: [
      { kind: "command", run: "bun run lenses" },
      { kind: "command", run: "bun run ontology" },
      { kind: "reason", why: "Whether a fact was put in the model and not left in chat cannot be proved by a tool; the generated-file check only proves the Markdown matches the model." },
    ],
  },
];

export const capabilities: readonly Capability[] = [
  {
    id: "cap-1",
    order: 1,
    title: "Compiler ratchet",
    words: "isolatedDeclarations on, skipLibCheck off for our own libraries, and a check that fails if a base compiler flag is loosened.",
    status: "done",
    check: { kind: "command", run: "bun run ratchet" },
  },
  {
    id: "cap-2",
    order: 2,
    title: "Type tests",
    words: "Each spec carries compile-time assertions of its own shape, and each library's public declarations are digested so a surface change names its decision.",
    status: "done",
    check: { kind: "command", run: "bun run typecheck && bun run surface" },
  },
  {
    id: "cap-3",
    order: 3,
    title: "Model checking",
    words: "Release, wipe and merge gates are typed state machines whose every transition, illegal ones included, a check explores, with an SMT solver (Z3 as WebAssembly) or Quint for the invariants where one can run.",
    status: "done",
    check: { kind: "command", run: "bun run gates" },
  },
  {
    id: "cap-4",
    order: 4,
    title: "Specs bind code",
    words: "Code declares the requirement it satisfies, and a requirement with no code, or code citing a retired requirement, fails.",
    status: "done",
    check: { kind: "command", run: "bun run bind" },
  },
  {
    id: "cap-5",
    order: 5,
    title: "Mutation testing",
    words: "A periodic run breaks the code on purpose and fails where the tests do not notice.",
    status: "done",
    check: { kind: "command", run: "bun run mutate" },
  },
  {
    id: "cap-6",
    order: 6,
    title: "Live against model",
    words: "A typed reader of live state reports each difference from the records and never fixes one.",
    status: "done",
    check: { kind: "command", run: "bun test test/live.test.ts" },
  },
  {
    id: "cap-7",
    order: 7,
    title: "Property tests",
    words: "Every decoder has a round-trip property with its failing seeds kept.",
    status: "done",
    check: { kind: "command", run: "bun run decoders" },
  },
  {
    id: "cap-8",
    order: 8,
    title: "Lens regeneration",
    words: "Every generated file is rebuilt from scratch on a clean checkout, and a hand edit or stale file fails.",
    status: "done",
    check: { kind: "command", run: "bun run lenses" },
  },
];
