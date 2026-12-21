/** Compile-time assertions of the shapes of the typed model. They are checked by `bun run typecheck`; there is nothing to run. */
import type { Article, ArticleId, Capability, CapabilityId, CapabilityStatus, Check, Constitution, Decision, DecisionId, IsoDate, Library, RequiredFlag, Scope, Spec, SpecBlock, SurfaceRecord } from "../model/schema.ts";

export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
export type Expect<T extends true> = T;

export type CheckKinds = Expect<Equal<Check["kind"], "command" | "capability" | "unbuilt" | "reason">>;
export type CheckCommand = Expect<Equal<Extract<Check, { kind: "command" }>, { readonly kind: "command"; readonly run: string }>>;
export type CheckCapability = Expect<Equal<Extract<Check, { kind: "capability" }>, { readonly kind: "capability"; readonly capability: CapabilityId }>>;
export type CheckUnbuilt = Expect<Equal<Extract<Check, { kind: "unbuilt" }>, { readonly kind: "unbuilt"; readonly what: string }>>;
export type CheckReason = Expect<Equal<Extract<Check, { kind: "reason" }>, { readonly kind: "reason"; readonly why: string }>>;

export type ArticleKeys = Expect<Equal<keyof Article, "id" | "title" | "words" | "adopted" | "scope" | "checks">>;
export type ArticleHasAtLeastOneCheck = Expect<Equal<Article["checks"], readonly [Check, ...Check[]]>>;
export type ArticleHasAtLeastOneScope = Expect<Equal<Article["scope"], readonly [Scope, ...Scope[]]>>;
export type CapabilityKeys = Expect<Equal<keyof Capability, "id" | "order" | "title" | "words" | "status" | "check">>;
export type CapabilityStatuses = Expect<Equal<CapabilityStatus, "not-started" | "in-progress" | "done">>;
export type DecisionKeys = Expect<Equal<keyof Decision, "id" | "date" | "question" | "answer" | "ownersWords" | "scope" | "articles" | "check">>;
export type ConstitutionKeys = Expect<Equal<keyof Constitution, "title" | "intro" | "version" | "ratified" | "amended" | "governance">>;
export type RequiredFlagKeys = Expect<Equal<keyof RequiredFlag, "flag" | "value">>;
export type LibraryKeys = Expect<Equal<keyof Library, "name" | "paths">>;
export type SurfaceRecordKeys = Expect<Equal<keyof SurfaceRecord, "library" | "digest" | "decision">>;
export type Scopes = Expect<Equal<Scope, "all-code" | "runtime" | "compiler" | "specs" | "docs" | "device" | "images" | "repo">>;
export type Ids = Expect<Equal<[ArticleId, CapabilityId, DecisionId, IsoDate], [`art-${string}`, `cap-${number}`, `dec-${number}`, `${number}-${number}-${number}`]>>;
export type SpecKeys = Expect<Equal<keyof Spec, "number" | "slug" | "title" | "ownersWords" | "blocks" | "requirements">>;
export type SpecBlockKinds = Expect<Equal<SpecBlock["kind"], "heading" | "paragraph" | "bullets" | "numbered" | "requirements">>;
export type SpecRequirementsAreExactlyTheUnion = Expect<Equal<keyof Spec<"a-1" | "a-2">["requirements"], "a-1" | "a-2">>;
