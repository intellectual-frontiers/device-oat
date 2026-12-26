import { factAttributes, readFirmwareFacts } from "../collect/firmware-facts.ts";
/** OpenTelemetry over OTLP/HTTP JSON to the local collector (127.0.0.1:4318). If the collector is unreachable, records are spooled to a
 *  local JSONL file so nothing is lost; the collector's filelog receiver (or `device-ops otel replay`) picks them up. No SDK dependency. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { hostname } from "node:os";

export type Attrs = Readonly<Record<string, string | number | boolean>>;
export type Level = "DEBUG" | "INFO" | "WARN" | "ERROR";

const kv = (a: Attrs) => Object.entries(a).map(([key, v]) => ({
  key, value: typeof v === "string" ? { stringValue: v } : typeof v === "boolean" ? { boolValue: v } : Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v },
}));
const hex = (n: number): string => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");
const nowNs = (): string => `${BigInt(Date.now()) * 1_000_000n}`;
const SEV: Readonly<Record<Level, number>> = { DEBUG: 5, INFO: 9, WARN: 13, ERROR: 17 };

export interface Telemetry {
  readonly traceId: string;
  log(level: Level, body: string, attrs?: Attrs): Promise<void>;
  gauge(name: string, value: number, attrs?: Attrs, unit?: string): Promise<void>;
  span<T>(name: string, attrs: Attrs, f: (spanId: string) => Promise<T>): Promise<T>;
}

export interface TelemetryOptions { readonly endpoint: string; readonly spoolPath: string; readonly machineId: string; readonly runId: string }

export const makeTelemetry = (o: TelemetryOptions): Telemetry => {
  const traceId = hex(16);
  const resource = { attributes: kv({ "service.name": "device-ops", "service.version": "0.1.0", "host.name": hostname(), "device.ops.machine_id": o.machineId, "device.ops.run_id": o.runId, ...factAttributes(readFirmwareFacts()) }) };
  const post = async (path: string, body: unknown): Promise<void> => {
    try {
      const res = await fetch(`${o.endpoint}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch {
      try { mkdirSync(dirname(o.spoolPath), { recursive: true }); appendFileSync(o.spoolPath, `${JSON.stringify({ path, body })}\n`); } catch { /* telemetry must never break a run */ }
    }
  };
  return {
    traceId,
    log: (level, body, attrs = {}) => post("/v1/logs", { resourceLogs: [{ resource, scopeLogs: [{ scope: { name: "device-ops" }, logRecords: [{ timeUnixNano: nowNs(), severityNumber: SEV[level], severityText: level, body: { stringValue: body }, attributes: kv(attrs), traceId }] }] }] }),
    gauge: (name, value, attrs = {}, unit = "") => post("/v1/metrics", { resourceMetrics: [{ resource, scopeMetrics: [{ scope: { name: "device-ops" }, metrics: [{ name, unit, gauge: { dataPoints: [{ timeUnixNano: nowNs(), asDouble: value, attributes: kv(attrs) }] } }] }] }] }),
    span: async (name, attrs, f) => {
      const spanId = hex(8); const start = nowNs();
      let status = 1; let msg = "";
      try { return await f(spanId); } catch (e: unknown) { status = 2; msg = e instanceof Error ? e.message : String(e); throw e; }
      finally { await post("/v1/traces", { resourceSpans: [{ resource, scopeSpans: [{ scope: { name: "device-ops" }, spans: [{ traceId, spanId, name, kind: 1, startTimeUnixNano: start, endTimeUnixNano: nowNs(), attributes: kv(attrs), status: { code: status, message: msg } }] }] }] }); }
    },
  };
};

/** Re-send records that were spooled while the collector was down, as the metrics, traces and logs they were. Returns how many were sent. */
export const replaySpool = async (endpoint: string, spoolPath: string): Promise<number> => {
  if (!existsSync(spoolPath)) return 0;
  const work = `${spoolPath}.replaying`;
  try { renameSync(spoolPath, work); } catch { return 0; }
  let sent = 0; const failed: string[] = [];
  for (const line of readFileSync(work, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      const rec = JSON.parse(line) as { path: string; body: unknown };
      const res = await fetch(`${endpoint}${rec.path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(rec.body), signal: AbortSignal.timeout(3000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      sent++;
    } catch { failed.push(line); }
  }
  if (failed.length > 0) appendFileSync(spoolPath, `${failed.join("\n")}\n`);
  try { renameSync(work, `${work}.done`); } catch { /* ignore */ }
  return sent;
};
