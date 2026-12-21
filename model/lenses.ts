import type { Lens } from "./schema.ts";
import { specs } from "./specs/index.ts";

export const lenses: readonly Lens[] = [
  { path: ".specify/memory/constitution.md", generator: "constitution" },
  { path: "docs/decisions.md", generator: "decisions" },
  { path: "docs/ontology.md", generator: "ontology" },
  { path: "README.md", generator: "readme" },
  { path: "docs/roadmap.md", generator: "roadmap" },
  ...specs.map((s): Lens => ({ path: `specs/${s.number}-${s.slug}/spec.md`, generator: "spec", number: s.number })),
];
