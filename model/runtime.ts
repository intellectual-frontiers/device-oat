import type { RuntimeMinimums } from "./schema.ts";

/** art-language and art-runtime: TypeScript 7.1 or later, Bun 1.5 or later. `bun run engines` holds package.json and bun.lock to these. */
export const minimums: RuntimeMinimums = { bun: "1.5.0", typescript: "7.1.0" };
