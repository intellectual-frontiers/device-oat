import type { Lens } from "./schema.ts";

export const lenses: readonly Lens[] = [
  { path: ".specify/memory/constitution.md", generator: "constitution" },
  { path: "docs/decisions.md", generator: "decisions" },
];
