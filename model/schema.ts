/** Shapes of the typed constitution and decision records. Model files hold data only and import only types from here. */

export type IsoDate = `${number}-${number}-${number}`;
export type ArticleId = `art-${string}`;
export type CapabilityId = `cap-${number}`;
export type DecisionId = `dec-${number}`;

/** Where an article or decision applies. */
export type Scope = "all-code" | "runtime" | "compiler" | "specs" | "docs" | "device" | "images" | "repo";

/**
 * How a rule is verified. A rule has at least one check, or states why none can exist (`reason`).
 * `unbuilt` is an honest gap: the check is named but nothing runs it yet.
 */
export type Check =
  | { readonly kind: "command"; readonly run: string }
  | { readonly kind: "capability"; readonly capability: CapabilityId }
  | { readonly kind: "unbuilt"; readonly what: string }
  | { readonly kind: "reason"; readonly why: string };

export interface Article {
  readonly id: ArticleId;
  readonly title: string;
  /** The owner's words (or the ratified wording), verbatim. */
  readonly words: string;
  readonly adopted: IsoDate;
  readonly scope: readonly [Scope, ...Scope[]];
  readonly checks: readonly [Check, ...Check[]];
}

export type CapabilityStatus = "not-started" | "in-progress" | "done";

/** One anti-drift capability from the drift article; built one small change at a time, in `order`. */
export interface Capability {
  readonly id: CapabilityId;
  readonly order: number;
  readonly title: string;
  readonly words: string;
  readonly status: CapabilityStatus;
  readonly check: Check;
}

export interface Decision {
  readonly id: DecisionId;
  readonly date: IsoDate;
  readonly question: string;
  readonly answer: string;
  /** The owner's words, verbatim, as they were given. */
  readonly ownersWords: string;
  readonly scope: readonly [Scope, ...Scope[]];
  readonly articles: readonly ArticleId[];
  readonly check: Check;
}

export interface Constitution {
  readonly title: string;
  readonly intro: string;
  readonly version: string;
  readonly ratified: IsoDate;
  readonly amended: IsoDate;
  readonly governance: string;
}

/** One compiler option of the base tsconfig and the value it must keep. */
export interface RequiredFlag {
  readonly flag: string;
  readonly value: boolean;
}

/** A public library of the repository: a named set of source files whose declarations form its surface. */
export interface Library {
  readonly name: string;
  /** Repository-relative path prefixes; every .ts file under one of them is part of the library. */
  readonly paths: readonly [string, ...string[]];
}

/**
 * The recorded digest of a library's public declarations. Records are append-only per library: the last one is
 * current, and each cites a decision no other record of that library cites, so a changed surface names a new decision.
 */
export interface SurfaceRecord {
  readonly library: string;
  readonly digest: string;
  readonly decision: DecisionId;
}

/** `<spec number>-<label>`, for example `010-R3` or `001-FR-002`. */
export type RequirementId = `${number}-${string}`;
export type RequirementStatus = "active" | "retired";
export interface Requirement { readonly id: RequirementId; readonly status: RequirementStatus }

/** A source file whose logic is mutated on purpose, and the tests that must notice. */
export interface MutationTarget { readonly file: string; readonly tests: readonly [string, ...string[]] }
/** A mutant the tests did not notice when the baseline was taken: `<file>#<line hash>:<operator>:<nth in line>`. The list may only shrink. */
export type SurvivorId = `${string}#${string}:${string}:${number}`;

export type ExpectationId = `exp-${string}`;
/** What to look at on a live device. Every probe only reads. */
export type Observe =
  | { readonly kind: "path-type"; readonly path: string; readonly expect: "dir" | "file" }
  | { readonly kind: "file-mode"; readonly path: string; readonly mode: number; readonly presence: "required" | "optional" }
  | { readonly kind: "unit-active"; readonly unit: string }
  | { readonly kind: "command-contains"; readonly cmd: string; readonly args: readonly string[]; readonly text: string };
/** A fact the records state about a live device, with the record it comes from. */
export interface Expectation {
  readonly id: ExpectationId;
  readonly words: string;
  /** Where the records state it: an article id, a spec requirement or a file. */
  readonly source: string;
  readonly applies: "always" | "installed";
  readonly observe: Observe;
}
export interface Pin { readonly name: string; readonly version: string; readonly sha256: string | null; readonly source: string }

/** A property test registered for a decoder: `round-trip` decodes what an encoder wrote and gets it back; `total` feeds arbitrary input and demands a typed result, never a throw or a malformed value. */
export interface DecoderProperty { readonly id: string; readonly kind: "round-trip" | "total" }
export interface DecoderEntry { readonly name: string; readonly module: string; readonly properties: readonly [DecoderProperty, ...DecoderProperty[]] }

/** A generated file (a lens over the model). Hand edits are lost: `bun run lenses` rebuilds every lens from a clean copy and fails on any difference. */
export type Lens =
  | { readonly path: string; readonly generator: "constitution" }
  | { readonly path: string; readonly generator: "decisions" }
  | { readonly path: string; readonly generator: "ontology" }
  | { readonly path: string; readonly generator: "readme" }
  | { readonly path: string; readonly generator: "roadmap" }
  | { readonly path: string; readonly generator: "spec"; readonly number: string };

export type LintRule = "any" | "assertion" | "non-null" | "ts-directive" | "bun-api";
/** Existing violations of a lint rule in one file. A count may only fall; a file with no entry must have none. */
export interface LintBaseline { readonly file: string; readonly rule: LintRule; readonly count: number }
/** The runtime and compiler minimums the constitution states. */
export interface RuntimeMinimums { readonly bun: string; readonly typescript: string }

export interface SpecQuote { readonly date: IsoDate; readonly words: string }
/** A block of a generated guide such as the README. Lists and cells keep their inline Markdown; list items may carry indented continuation lines. */
export type DocBlock =
  | { readonly kind: "heading"; readonly level: 1 | 2 | 3 | 4; readonly text: string }
  | { readonly kind: "paragraph"; readonly text: string }
  | { readonly kind: "bullets"; readonly items: readonly string[] }
  | { readonly kind: "numbered"; readonly items: readonly string[] }
  | { readonly kind: "code"; readonly lang: string; readonly text: string }
  | { readonly kind: "table"; readonly header: readonly string[]; readonly rows: readonly (readonly string[])[] };
export type SpecBlock =
  | { readonly kind: "heading"; readonly text: string; /** 2 when absent */ readonly level?: 3 | 4 }
  | { readonly kind: "paragraph"; readonly text: string }
  | { readonly kind: "bullets"; readonly items: readonly string[] }
  | { readonly kind: "numbered"; readonly items: readonly string[] }
  /** Where the requirement list renders. A spec without this block has it appended under a "Requirements" heading. */
  | { readonly kind: "requirements" };
/**
 * A feature spec as typed data. `R` is the exact set of its requirement ids, so adding or dropping a requirement without
 * changing the union (and the other way round) does not compile. Its Markdown is a lens: `bun run gen`.
 */
export interface Spec<R extends string = RequirementId> {
  readonly number: string;
  readonly slug: string;
  readonly title: string;
  readonly ownersWords: readonly SpecQuote[];
  readonly blocks: readonly SpecBlock[];
  /** Keyed by requirement id; the label is the id without the spec number (`017-FR-001` is FR-001). */
  readonly requirements: Readonly<Record<R, { readonly text: string }>>;
}

export type ConceptId = `concept-${string}`;
export type RelationId = `rel-${string}`;
/** A type exported by a module of the repository that implements a concept. */
export interface CodeRef { readonly module: string; readonly type: string }
/** One idea of the device-oat domain. `variants` is the exact set of cases of its sum type in code, checked against the code. */
export interface Concept {
  readonly id: ConceptId;
  readonly name: string;
  readonly definition: string;
  /** Where the records or the code state it. */
  readonly source: string;
  /** The code type that is this concept, or null when it is not a code type (a framework, a report view). */
  readonly code: CodeRef | null;
  readonly variants: readonly string[] | null;
  readonly requirements: readonly RequirementId[];
  readonly decisions: readonly DecisionId[];
}
export type RelationKind = "has-one" | "has-many" | "refers-to" | "maps-to" | "produces";
export interface Relation {
  readonly id: RelationId;
  readonly from: ConceptId;
  readonly kind: RelationKind;
  readonly to: ConceptId;
  readonly words: string;
  /** The property of the `from` code type that carries the relation, checked against the code; null when no property does. */
  readonly codeField: string | null;
}
/** Exported types of a module that must each be a concept, except the listed ones; the list may only shrink. */
export interface Coverage { readonly module: string; readonly unmodelled: readonly string[] }
