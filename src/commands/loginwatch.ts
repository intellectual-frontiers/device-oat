/** `device-ops login-watch`: follows the journal for ssh and console logins and mails them. A separate service: a dead relay or a full queue can never delay a login. */
import { appendFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { hostname } from "node:os";
import { type Paths } from "../core/paths.ts";
import { digest, newPending, onFailure, onLogin, parseAuthLine } from "../security/logins.ts";
import { sendNotice } from "./notice.ts";

// @satisfies 024-FR-017
/** The journalctl arguments. --since, --cursor, --cursor-file and --after-cursor exclude each other: with a saved cursor only the cursor file is given, the first time only "no history" plus the cursor file that will be written. */
export const journalArgs = (varDir: string, cursorExists: boolean): readonly string[] => [
  "-f", "-o", "cat", ...(cursorExists ? [] : ["-n", "0"]), `--cursor-file=${varDir}/loginwatch.cursor`,
  "SYSLOG_IDENTIFIER=sshd", "SYSLOG_IDENTIFIER=sshd-session", "SYSLOG_IDENTIFIER=login",
];

export const loginWatch = async (paths: Paths): Promise<number> => {
  const p = newPending(); const host = hostname();
  const send = (o: { readonly label: string; readonly body: string } | null): void => { if (o !== null) void sendNotice(paths, o.label, o.body).catch(() => undefined); };   // fire and forget: never awaited by the reader
  const j = spawn("journalctl", [...journalArgs(paths.var, existsSync(`${paths.var}/loginwatch.cursor`))], { stdio: ["ignore", "pipe", "inherit"] });
  const timer = setInterval(() => send(digest(p, Date.now(), host)), 60_000);
  const rl = createInterface({ input: j.stdout });
  rl.on("line", (line) => {
    const e = parseAuthLine(line); if (e === null) return;
    const note = (what: string): void => { try { appendFileSync(`${paths.var}/logins.log`, `${new Date().toISOString()} ${what}\n`, { mode: 0o644 }); } catch { /* the log is a convenience */ } };
    if (e.tag === "failed") { onFailure(p, e); note(`failed ${e.method} user=${e.user} from=${e.from} (counted for the summary)`); }
    else { const o = onLogin(p, e, Date.now(), host); note(e.tag === "ok" ? `login user=${e.user} from=${e.from} ${e.method} ${e.key ?? ""} -> ${o === null ? "counted, not mailed (repeat or hourly cap)" : "mailed"}` : `console login user=${e.user} -> ${o === null ? "counted" : "mailed"}`); send(o); }
  });
  return new Promise((resolve) => { j.on("close", (code) => { clearInterval(timer); resolve(code ?? 1); }); });
};
