import type { Spec } from "../schema.ts";
import { spec015 } from "./spec015.ts";
import { spec017 } from "./spec017.ts";
import { spec018 } from "./spec018.ts";
import { spec019 } from "./spec019.ts";
import { spec021 } from "./spec021.ts";

/** Specs that are typed data. Their spec.md is generated; the others are still Markdown (`bun run bind` reads both). */
export const specs: readonly Spec[] = [spec015, spec017, spec018, spec019, spec021];
