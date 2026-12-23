import type { Library, SurfaceRecord } from "./schema.ts";

export const libraries: readonly Library[] = [
  { name: "core", paths: ["src/core/"] },
  { name: "domain", paths: ["src/domain/"] },
  { name: "model-schema", paths: ["model/schema.ts"] },
];

/** Append a record (never edit one) when a library's public declarations change; cite a decision no earlier record of that library cites. */
export const surfaces: readonly SurfaceRecord[] = [
  { library: "core", digest: "484b288af53bbafd40169d6dc9a06a1bf9c9dd42bcdeb8d6e1f4ccd08e9dbc86", decision: "dec-5" },
  { library: "core", digest: "bbfb8da227ab90537202aab28d84520ad13d3293efe3ba98a7cbaba98d10f77c", decision: "dec-60" },
  { library: "core", digest: "115b34af5542ad54041f25ac58c79b66c75ef69acefe5832f404fba96b4ced7a", decision: "dec-61" },
  { library: "core", digest: "8e7a7bc266798f97b3981bef9d4e5a7066333c7cd889fc82444cc287f99063c5", decision: "dec-63" },
  { library: "domain", digest: "4826717b7cad6795184f18939c2e2ea19ca74cbaa663a43a9545cf793dd3a77c", decision: "dec-5" },
  { library: "domain", digest: "cb028dbd4b5db62d62970f4a75016fdf2778f28eec2b3be104024925dff050cf", decision: "dec-36" },
  { library: "domain", digest: "d1d559bd920b9fcc0bcd95783835e6f3d3c0a9e07eb5dc961c580d4371104907", decision: "dec-59" },
  { library: "domain", digest: "8a5a9729b7f3690ae3719f722c04597a7fea5bd68dd8c8c69d7ad2627d007e44", decision: "dec-62" },
  { library: "model-schema", digest: "b35325a0dc78804db5299afb68c1f5849c915c8fd9ac05ee9c68b5ba3ada8b0e", decision: "dec-5" },
  { library: "model-schema", digest: "b5956fb30d0a69f105fb839fb85acf312a320d67b05f064830b651eb576a20f3", decision: "dec-8" },
  { library: "model-schema", digest: "dde7dcd32fd69065dcb60795390ba55cee828cf9e8b3603457d9c4c124ed4ac9", decision: "dec-9" },
  { library: "model-schema", digest: "452882b8c16f23816e026eaaa412e8287b5c3b0cdc85b305661b941c5aa52c13", decision: "dec-10" },
  { library: "model-schema", digest: "a5ef14eba13a033626c4d0bd00526b5d5d7cf6cf6165933a6521b5647fc7ec98", decision: "dec-11" },
  { library: "model-schema", digest: "a1aba2de51551c8e6eceb9eff1d69a8f0378e3022dd4be61cbe80e67e5df508e", decision: "dec-12" },
  { library: "model-schema", digest: "12e29449148e4bd176a566d07d4a44977e982610a52a20949dcd4fae3df61082", decision: "dec-13" },
  { library: "model-schema", digest: "87f5d4b39bcf7f2e700de414cff556d434ab6e099821a0e03bec63f5e8e73ebd", decision: "dec-18" },
  { library: "model-schema", digest: "492333ae2637cb8195a581892890e7dea6211eadf689087138983c7d9b81f091", decision: "dec-19" },
  { library: "model-schema", digest: "6f2d5deab90f99d1e58be82e1988b2ada3a55241be40e327d4697e860c2e3549", decision: "dec-20" },
  { library: "model-schema", digest: "dccd119ae7db801613a3b113ccd89c8dd699ea336512efe1d31c70e0dc68616c", decision: "dec-34" },
  { library: "model-schema", digest: "9eebdbe96b70a6b90de54c368ecdde4760044b6b971375348f1852c0a7a516a5", decision: "dec-64" },
  { library: "core", digest: "0d147ee307c7251b9477cecb8819cfd6e3f2d4ea4f05c82d843eccbeba856c64", decision: "dec-67" },
];
