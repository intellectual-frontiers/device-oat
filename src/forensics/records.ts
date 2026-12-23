/**
 * The records the machine keeps, as OpenTelemetry log records (the shape of the log data model: time, severity, body, resource and attributes),
 * one JSON object a line. They are made here and read back here, through one decoder, so no other place parses them by hand.
 *
 * @module
 */
import { type Beat, explain, alarming, type Verdict } from "./verdict.ts";

/** Who and when: the machine and its boot. */
export type Resource = { readonly host: string; readonly bootId: string };

/** What the machine measured at a beat. */
export type Sample = { readonly load1: number; readonly load5: number; readonly tempsC: readonly number[]; readonly memAvailKb: number; readonly uptimeS: number };

const nano = (seconds: number): string => `${Math.floor(seconds)}000000000`;

/** A JSON string literal: quotes, backslashes and control characters escaped. The records are written here and not by a general encoder because the program runs alone on a bare machine. */
const quote = (text: string): string => `"${text.replace(/[\\"\u0000-\u001f]/gu, (c) => (c === "\\" ? "\\\\" : c === '"' ? '\\"' : `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`))}"`;
const num = (n: number): string => (Number.isFinite(n) ? String(n) : "0");
const head = (r: Resource, at: number, severity: "INFO" | "ERROR", body: string): string =>
  `{"timeUnixNano":${quote(nano(at))},"severityText":${quote(severity)},"body":${quote(body)},"resource":{"host.name":${quote(r.host)},"boot.id":${quote(r.bootId)}}`;

/** The heartbeat line for a sample. */
export const heartbeat = (r: Resource, s: Sample, at: number): string =>
  `${head(r, at, "INFO", "heartbeat")},"attributes":{"event":"heartbeat","load1":${num(s.load1)},"load5":${num(s.load5)},"temps_c":[${s.tempsC.map(num).join(",")}],"mem_avail_kb":${num(s.memAvailKb)},"uptime_s":${num(s.uptimeS)}}}`;

/** The ledger line for a boot: how the one before it ended, what kernel and what command line it came up with. */
export const bootLine = (r: Resource, v: Verdict, kernel: string, cmdline: string, at: number): string =>
  `${head(r, at, alarming(v) ? "ERROR" : "INFO", "boot ledger")},"attributes":{"event":"boot","previous_boot":${quote(v.kind)},"reason":${quote(explain(v))},"kernel":${quote(kernel)},"cmdline":${quote(cmdline)}}}`;

/** The last beat of a heartbeat file's last line, read back from the shape written above; undefined when the line is not a heartbeat. */
export const lastBeat = (line: string | undefined): Beat | undefined => {
  const load1 = line?.match(/"load1":(-?[0-9.]+(?:e[+-]?[0-9]+)?)/u)?.[1];
  if (load1 === undefined) return undefined;
  const temps = (line?.match(/"temps_c":\[([0-9.,-]*)\]/u)?.[1] ?? "").split(",").filter((t) => t !== "").map(Number).filter((t) => Number.isFinite(t));
  return { load1: Number(load1), hottestC: temps.length === 0 ? undefined : Math.max(...temps) };
};

/** The newest `n` lines of a text. */
export const tail = (text: string, n: number): readonly string[] => text.split("\n").filter((l) => l !== "").slice(-n);

/** A thermal zone reading in millidegrees as whole degrees, or null for noise: not a number, zero or negative (an unset sensor reads e.g. -263200) or above 150 C. */
export const zoneTempC = (milli: number): number | null => (Number.isFinite(milli) && milli > 0 && milli < 150_000 ? Math.round(milli / 1000) : null);
