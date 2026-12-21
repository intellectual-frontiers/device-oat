import type { RequiredFlag } from "./schema.ts";

/** The strictest base compiler options. A flag may be added here; a flag in tsconfig.json may never differ from this list. */
export const requiredFlags: readonly RequiredFlag[] = [
  { flag: "strict", value: true },
  { flag: "noUncheckedIndexedAccess", value: true },
  { flag: "exactOptionalPropertyTypes", value: true },
  { flag: "noImplicitOverride", value: true },
  { flag: "noImplicitReturns", value: true },
  { flag: "noFallthroughCasesInSwitch", value: true },
  { flag: "noPropertyAccessFromIndexSignature", value: true },
  { flag: "noUnusedLocals", value: true },
  { flag: "noUnusedParameters", value: true },
  { flag: "useUnknownInCatchVariables", value: true },
  { flag: "verbatimModuleSyntax", value: true },
  { flag: "isolatedModules", value: true },
  { flag: "erasableSyntaxOnly", value: true },
  { flag: "isolatedDeclarations", value: true },
  { flag: "declaration", value: true },
  { flag: "forceConsistentCasingInFileNames", value: true },
  { flag: "skipLibCheck", value: false },
];
