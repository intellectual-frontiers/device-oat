import type { Pin } from "./schema.ts";

/** Versions the image build pins. `bun run pins` fails if image/build.sh differs; `device-oat live` compares a device with them. */
export const pins: readonly Pin[] = [
  { name: "otelcol-contrib", version: "0.130.0", sha256: null, source: "image/build.sh OTELCOL_VERSION" },
  { name: "osquery", version: "5.19.0", sha256: "b97b1fdc717c7aa6afad0e5af991e555d1316a65bcb79224549d8ac29b05af5f", source: "image/build.sh OSQUERY_VERSION" },
  { name: "otel-tui", version: "0.7.6", sha256: "1fffba2004cc079e53ed30cf7f45103db0b498f46776233877b02ce85d2f5f0d", source: "image/build.sh OTELTUI_VERSION" },
];
