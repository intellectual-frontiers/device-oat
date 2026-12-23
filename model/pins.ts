import type { Pin } from "./schema.ts";

/** The sha256 of each pin is that of its .deb (otel-tui: its tarball); the other artifacts of a program are pinned in src/install/tools.ts. Versions that `device-oat install` downloads and checks by sha256; `device-oat live` compares a device with them. */
export const pins: readonly Pin[] = [
  { name: "otelcol-contrib", version: "0.130.0", sha256: "adc2a6da5c8aff7ad286d4ccaadccaa6b49656cf01fa767a9146ed33e1456176", source: "install" },
  { name: "osquery", version: "5.19.0", sha256: "b97b1fdc717c7aa6afad0e5af991e555d1316a65bcb79224549d8ac29b05af5f", source: "install" },
  { name: "otel-tui", version: "0.7.6", sha256: "1fffba2004cc079e53ed30cf7f45103db0b498f46776233877b02ce85d2f5f0d", source: "install" },
];
