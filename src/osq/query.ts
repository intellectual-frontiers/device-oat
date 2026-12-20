/** osquery as the source for what it supports. Output is decoded, never cast; a failure returns an error value and the caller falls back. */
import { err, ok, type Result } from "../core/result.ts";
import { run } from "../core/exec.ts";

export type Row = Readonly<Record<string, string>>;
export type OsqError = { readonly tag: "missing" } | { readonly tag: "failed"; readonly why: string } | { readonly tag: "bad-json"; readonly why: string };

export const OSQUERYI = ["osqueryi", "/opt/osquery/bin/osqueryi"] as const;
const binary = (): string | null => { for (const b of OSQUERYI) { if (Bun.which(b) !== null || (b.startsWith("/") && Bun.file(b).size > 0)) return b; } return null; };

/** Decode osquery's JSON (an array of string-valued objects). */
export const decodeRows = (text: string): Result<readonly Row[], OsqError> => {
  let j: unknown;
  try { j = JSON.parse(text); } catch (e: unknown) { return err({ tag: "bad-json", why: e instanceof Error ? e.message : String(e) }); }
  if (!Array.isArray(j)) return err({ tag: "bad-json", why: "not an array" });
  const rows: Row[] = [];
  for (const r of j) {
    if (typeof r !== "object" || r === null || Array.isArray(r)) return err({ tag: "bad-json", why: "row is not an object" });
    const o: Record<string, string> = {};
    for (const [k, v] of Object.entries(r as Record<string, unknown>)) o[k] = typeof v === "string" ? v : String(v ?? "");
    rows.push(o);
  }
  return ok(rows);
};

export const osq = async (sql: string, configPath: string | null = null): Promise<Result<readonly Row[], OsqError>> => {
  const bin = binary();
  if (bin === null) return err({ tag: "missing" });
  const args = ["--json", ...(configPath !== null ? ["--config_path", configPath, "--config_plugin", "filesystem"] : []), sql];
  const r = await run(bin, args, { timeoutMs: 60_000 });
  if (r.tag === "err") return err({ tag: "failed", why: r.error.tag });
  if (r.value.code !== 0) return err({ tag: "failed", why: r.value.stderr.trim().slice(0, 200) });
  return decodeRows(r.value.stdout);
};
