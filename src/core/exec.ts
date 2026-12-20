/** Typed command execution: never throws, always bounded by a timeout. */
import { readFile } from "node:fs/promises";
import { err, ok, type Result } from "./result.ts";

export interface ExecOk { readonly stdout: string; readonly stderr: string; readonly code: number }
export type ExecError =
  | { readonly tag: "not-found"; readonly cmd: string }
  | { readonly tag: "timeout"; readonly cmd: string; readonly afterMs: number }
  | { readonly tag: "spawn-failed"; readonly cmd: string; readonly message: string };

export const describeExecError = (e: ExecError): string => {
  switch (e.tag) {
    case "not-found": return `${e.cmd}: command not found`;
    case "timeout": return `${e.cmd}: timed out after ${e.afterMs} ms`;
    case "spawn-failed": return `${e.cmd}: ${e.message}`;
  }
};

export const run = async (cmd: string, args: readonly string[], opts: { timeoutMs?: number; stdin?: string } = {}): Promise<Result<ExecOk, ExecError>> => {
  const timeoutMs = opts.timeoutMs ?? 60_000;
  if (Bun.which(cmd) === null) return err({ tag: "not-found", cmd });
  try {
    const proc = Bun.spawn([cmd, ...args], { stdout: "pipe", stderr: "pipe", ...(opts.stdin !== undefined ? { stdin: new TextEncoder().encode(opts.stdin) } : {}) });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; proc.kill(); }, timeoutMs);
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    clearTimeout(timer);
    if (timedOut) return err({ tag: "timeout", cmd, afterMs: timeoutMs });
    return ok({ stdout, stderr, code });
  } catch (e: unknown) {
    return err({ tag: "spawn-failed", cmd, message: e instanceof Error ? e.message : String(e) });
  }
};

export const readText = async (path: string): Promise<string | null> => {
  try { return (await readFile(path, "utf8")).trim(); } catch { return null; }   // node:fs, because Bun.file().exists() is false for /proc files
};
