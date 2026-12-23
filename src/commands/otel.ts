/** `device-ops otel`: browse this machine's OpenTelemetry data (traces, metrics, logs) in a terminal UI (otel-tui, Apache-2.0).
 *  otel-tui reads one OTLP-JSON file and keeps following it, so the collector's three on-disk files are merged into one view file:
 *  the last lines of each, then everything new. It listens on spare ports so it never clashes with the collector on 4317/4318. */
import { mkdirSync, existsSync, closeSync, openSync } from "node:fs";
import { join } from "node:path";
import { collectedDir, type Paths } from "../core/paths.ts";

import { tools } from "../install/tools.ts";
/** The otel-tui this machine has (found by `device-ops ensure`), or the place it would be installed. */
export const otelTui = (): string => { const t = tools().find((x) => x.name === "otel-tui"); return t?.candidates.find((c) => existsSync(c)) ?? t?.entry ?? "otel-tui"; };
export const FILES = ["logs.jsonl", "metrics.jsonl", "traces.jsonl"] as const;
export const HISTORY_LINES = 20000;

/** Pure: the commands, so the wiring is unit-tested without a terminal. */
export const plan = (paths: Paths, view: string): { readonly follow: readonly string[]; readonly tui: readonly string[] } => ({
  follow: ["tail", "-q", "-n", String(HISTORY_LINES), "-F", ...FILES.map((f) => join(collectedDir(paths), f))],
  tui: [otelTui(), "--from-json-file", view, "--host", "127.0.0.1", "--http", "14318", "--grpc", "14317", "--disable-internal-metrics"],
});

export const otelBrowser = async (paths: Paths): Promise<number> => {
  if (!existsSync(otelTui())) { console.error(`${otelTui()} is not installed on this machine (run: sudo device-ops ensure)`); return 1; }
  if (!existsSync(collectedDir(paths))) { console.error(`no telemetry directory yet (${collectedDir(paths)}); the collector has not started`); return 1; }
  const dir = "/tmp/device-ops-otel-view"; mkdirSync(dir, { recursive: true, mode: 0o700 });
  const view = join(dir, `view-${process.pid}.jsonl`); closeSync(openSync(view, "w", 0o600));
  const p = plan(paths, view);
  const follower = Bun.spawn(["sh", "-c", `${p.follow.map((a) => `'${a}'`).join(" ")} >> '${view}' 2>/dev/null`], { stdout: "ignore", stderr: "ignore" });
  await Bun.sleep(1500);   // let the history land first
  console.log("otel-tui: browse traces, metrics and logs. Quit with q or Ctrl-C. (Only reads; it changes nothing on this machine.)");
  const tui = Bun.spawn([...p.tui], { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  const code = await tui.exited;
  follower.kill(); Bun.spawnSync(["pkill", "-P", String(follower.pid)]); Bun.spawnSync(["rm", "-f", view]);
  return code;
};
