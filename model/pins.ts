import type { Pin } from "./schema.ts";

/** Versions that `device-oat install` downloads and checks by sha256; `device-oat live` compares a device with them. */
export const pins: readonly Pin[] = [
  { name: "otelcol-contrib", version: "0.130.0", sha256: "292ac0d698e80282ec3d848238ffd6976c3cb97c3c169dec955754efc2293e71", source: "install" },
  { name: "osquery", version: "5.19.0", sha256: "3b9583cc037a2c5a7405d567083398103256a42e0fcfd026a11cc7aef410c772", source: "install" },
  { name: "otel-tui", version: "0.7.6", sha256: "1fffba2004cc079e53ed30cf7f45103db0b498f46776233877b02ce85d2f5f0d", source: "install" },
];
