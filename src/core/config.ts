/** /etc/device-oat/device-oat.json, decoded. Missing file or fields fall back to safe defaults. */
import { readFileSync } from "node:fs";
import { bool, nullable, num, object, orElse, str, type Decoder } from "./decode.ts";
import type { Depth } from "../run/profile.ts";

export interface Config {
  readonly depth: Depth;
  readonly afterFirstRun: "poweroff" | "stay";
  readonly removeMailKeyAtEnd: boolean;
  readonly tjmax: number | null;
  readonly otlpForward: string | null;
}
export const defaults: Config = { depth: "standard", afterFirstRun: "poweroff", removeMailKeyAtEnd: false, tjmax: null, otlpForward: null };

const depth: Decoder<Depth> = (u, p = "$") => (u === "quick" || u === "moderate" || u === "standard" || u === "thorough" ? { tag: "ok", value: u } : { tag: "err", error: { path: p, expected: "quick|moderate|standard|thorough", got: String(u) } });
const after: Decoder<"poweroff" | "stay"> = (u, p = "$") => (u === "poweroff" || u === "stay" ? { tag: "ok", value: u } : { tag: "err", error: { path: p, expected: "poweroff|stay", got: String(u) } });

const decode = object({
  depth: orElse(depth, defaults.depth), afterFirstRun: orElse(after, defaults.afterFirstRun),
  removeMailKeyAtEnd: orElse(bool, defaults.removeMailKeyAtEnd), tjmax: orElse(nullable(num), null), otlpForward: orElse(nullable(str), null),
});

export const loadConfig = (path: string): Config => {
  try { const r = decode(JSON.parse(readFileSync(path, "utf8"))); return r.tag === "ok" ? r.value : defaults; } catch { return defaults; }
};
