import type { Decision } from "./schema.ts";

export const decisions: readonly Decision[] = [
  {
    id: "dec-1",
    date: "2026-12-21",
    question: "Where should the typed constitution, ontology and decision records live?",
    answer: "In a `model/` folder of data-only TypeScript; Markdown is generated from it.",
    ownersWords: "Chose \"model/ folder, data-only TS\" on the decision card.",
    scope: ["repo", "specs"],
    articles: ["art-language", "art-facts"],
    check: { kind: "command", run: "bun run model" },
  },
  {
    id: "dec-2",
    date: "2026-12-21",
    question: "Which Bun version does the repository require?",
    answer: "Bun 1.5 or later; the earlier 1.4 wording is replaced.",
    ownersWords: "Bun 1.5 or later with `$` shell commands is the daily runtime of every command, check and test.",
    scope: ["runtime"],
    articles: ["art-runtime"],
    check: { kind: "unbuilt", what: "package.json engines.bun versus the runtime article" },
  },
  {
    id: "dec-3",
    date: "2026-12-21",
    question: "Does a rule need a check?",
    answer: "Every article carries at least one check, or a stated reason why none can exist; an unbuilt check is listed, never hidden.",
    ownersWords: "no rule without a check or a stated reason",
    scope: ["repo"],
    articles: ["art-drift", "art-facts"],
    check: { kind: "command", run: "bun run model" },
  },
  {
    id: "dec-4",
    date: "2026-12-21",
    question: "What should be built next?",
    answer: "Capability 1, the compiler ratchet: flags listed as data in model/compiler.ts, held by `bun run ratchet`; skipLibCheck is off everywhere because the repository has no libraries of its own.",
    ownersWords: "Chose \"Compiler ratchet (capability 1)\" on the decision card.",
    scope: ["compiler"],
    articles: ["art-compiler"],
    check: { kind: "command", run: "bun run ratchet" },
  },
];
