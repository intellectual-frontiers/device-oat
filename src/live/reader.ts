/** Reads a live device and reports each difference from the records. It only reads: nothing here writes, repairs or restarts. */
import { HOME } from "../update/sudoers.ts";
import type { Expectation, Observe } from "../../model/schema.ts";
import { assertNever } from "../core/result.ts";

/** What the reader needs from the machine. The real one is in host.ts; tests supply their own. */
export interface Host {
  readonly stat: (path: string) => Promise<{ readonly type: "dir" | "file" | "other"; readonly mode: number } | null>;
  readonly run: (cmd: string, args: readonly string[]) => Promise<{ readonly ok: boolean; readonly stdout: string } | null>;
}

export type Outcome =
  | { readonly kind: "agrees" }
  | { readonly kind: "skipped"; readonly why: string }
  | { readonly kind: "missing" }
  | { readonly kind: "wrong-type"; readonly found: "dir" | "file" | "other" }
  | { readonly kind: "wrong-mode"; readonly found: number }
  | { readonly kind: "not-active"; readonly state: string }
  | { readonly kind: "output-differs"; readonly got: string }
  | { readonly kind: "unreadable"; readonly why: string };

export interface Line { readonly expectation: Expectation; readonly outcome: Outcome }

const observe = async (host: Host, o: Observe): Promise<Outcome> => {
  switch (o.kind) {
    case "path-type": {
      const st = await host.stat(o.path);
      return st === null ? { kind: "missing" } : st.type === o.expect ? { kind: "agrees" } : { kind: "wrong-type", found: st.type };
    }
    case "file-mode": {
      const st = await host.stat(o.path);
      if (st === null) return o.presence === "optional" ? { kind: "agrees" } : { kind: "missing" };
      return (st.mode & 0o777) === o.mode ? { kind: "agrees" } : { kind: "wrong-mode", found: st.mode & 0o777 };
    }
    case "unit-active": {
      const r = await host.run("systemctl", ["is-active", o.unit]);
      if (r === null) return { kind: "unreadable", why: "systemctl could not be run" };
      return r.stdout.trim() === "active" ? { kind: "agrees" } : { kind: "not-active", state: r.stdout.trim() || "unknown" };
    }
    case "command-contains": {
      const r = await host.run(o.cmd, o.args);
      if (r === null) return { kind: "unreadable", why: `${o.cmd} could not be run` };
      return r.stdout.includes(o.text) ? { kind: "agrees" } : { kind: "output-differs", got: r.stdout.trim().slice(0, 120) };
    }
    default: return assertNever(o, "observe");
  }
};

export const readLive = async (host: Host, expectations: readonly Expectation[]): Promise<readonly Line[]> => {
  const root = await host.stat(`${HOME}/.local/bin`);
  const installed = root !== null && root.type === "dir";
  const out: Line[] = [];
  for (const expectation of expectations) {
    if (expectation.applies === "installed" && !installed) { out.push({ expectation, outcome: { kind: "skipped", why: "device-ops is not installed here" } }); continue; }
    out.push({ expectation, outcome: await observe(host, expectation.observe) });
  }
  return out;
};

export const describe = (o: Outcome): string => {
  switch (o.kind) {
    case "agrees": return "agrees";
    case "skipped": return `skipped: ${o.why}`;
    case "missing": return "missing";
    case "wrong-type": return `is a ${o.found}`;
    case "wrong-mode": return `mode is ${o.found.toString(8)}`;
    case "not-active": return `state is ${o.state}`;
    case "output-differs": return `reads "${o.got}"`;
    case "unreadable": return `cannot be read: ${o.why}`;
    default: return assertNever(o, "outcome");
  }
};

/** A difference is anything that is neither agreement nor an honest skip. An unreadable fact is a difference, never a pass. */
export const differences = (lines: readonly Line[]): readonly Line[] => lines.filter((l) => l.outcome.kind !== "agrees" && l.outcome.kind !== "skipped");
