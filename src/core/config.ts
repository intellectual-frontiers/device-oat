/** /etc/device-oat/device-oat.json, decoded. Missing file or fields fall back to safe defaults. */
import { readFileSync } from "node:fs";
import { bool, nullable, num, object, orElse, str, type Decoder } from "./decode.ts";
import { DEFAULT_FORWARD } from "../otel/forward.ts";
import type { Depth } from "../run/profile.ts";

export interface Config {
  readonly depth: Depth;
  readonly afterFirstRun: "poweroff" | "stay";
  readonly removeMailKeyAtEnd: boolean;
  readonly tjmax: number | null;
  readonly firmwareAutoUpdate: "install" | "report";   // spec 011: "report" (default) only emails; "install" flashes through the safety gates
  readonly otlpForward: string | null;   // OTLP/HTTP endpoint for a copy of all telemetry; null disables
}
export const defaults: Config = { depth: "fast", afterFirstRun: "poweroff", removeMailKeyAtEnd: false, tjmax: null, firmwareAutoUpdate: "report", otlpForward: DEFAULT_FORWARD };

const depth: Decoder<Depth> = (u, p = "$") => (u === "fast" || u === "quick" || u === "moderate" || u === "standard" || u === "thorough" ? { tag: "ok", value: u } : { tag: "err", error: { path: p, expected: "fast|quick|moderate|standard|thorough", got: String(u) } });
const after: Decoder<"poweroff" | "stay"> = (u, p = "$") => (u === "poweroff" || u === "stay" ? { tag: "ok", value: u } : { tag: "err", error: { path: p, expected: "poweroff|stay", got: String(u) } });

const fwMode: Decoder<"install" | "report"> = (u, p = "$") => (u === "install" || u === "report" ? { tag: "ok", value: u } : { tag: "err", error: { path: p, expected: "install|report", got: String(u) } });
const decode = object({
  firmwareAutoUpdate: orElse(fwMode, "report"),
  depth: orElse(depth, defaults.depth), afterFirstRun: orElse(after, defaults.afterFirstRun),
  removeMailKeyAtEnd: orElse(bool, defaults.removeMailKeyAtEnd), tjmax: orElse(nullable(num), null), otlpForward: orElse(nullable(str), DEFAULT_FORWARD),
});

export const loadConfig = (path: string): Config => {
  try { const r = decode(JSON.parse(readFileSync(path, "utf8"))); return r.tag === "ok" ? r.value : defaults; } catch { return defaults; }
};
