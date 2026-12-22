/** Login events from sshd and the console, turned into mails (spec 024 FR-014..017). Pure: parsing, rate limiting and the text of the mail. No secret can reach a mail: only the fields parsed here are used, never the raw line. */

export type LoginEvent =
  | { readonly tag: "ok"; readonly user: string; readonly from: string; readonly method: string; readonly key: string | null; readonly via: "ssh" }
  | { readonly tag: "ok-console"; readonly user: string }
  | { readonly tag: "failed"; readonly user: string; readonly from: string; readonly method: string; readonly knownUser: boolean };

const USER = "[A-Za-z0-9_.@-]{1,64}";
const IP = "[0-9A-Fa-f:.]{2,45}";

// @satisfies 024-FR-014
/** One journal line (message text only) from sshd or login. null = not a login event. */
export const parseAuthLine = (line: string): LoginEvent | null => {
  let m = new RegExp(`Accepted (publickey|password|keyboard-interactive/pam|hostbased|gssapi[a-z-]*) for (${USER}) from (${IP}) port \\d+ ssh2(?:: ([A-Z0-9-]+ SHA256:[A-Za-z0-9+/=]+))?`).exec(line);
  if (m !== null) return { tag: "ok", user: m[2] ?? "", from: m[3] ?? "", method: m[1] ?? "", key: m[4] ?? null, via: "ssh" };
  m = new RegExp(`Failed (publickey|password|keyboard-interactive/pam|none) for (invalid user )?(${USER}) from (${IP}) port \\d+`).exec(line);
  if (m !== null) return { tag: "failed", user: m[3] ?? "", from: m[4] ?? "", method: m[1] ?? "", knownUser: m[2] === undefined };
  m = new RegExp(`Invalid user (${USER}) from (${IP}) port \\d+`).exec(line);
  if (m !== null) return { tag: "failed", user: m[1] ?? "", from: m[2] ?? "", method: "unknown user", knownUser: false };
  m = new RegExp(`pam_unix\\(login:session\\): session opened for user (${USER})\\(uid=\\d+\\)`).exec(line);
  if (m !== null) return { tag: "ok-console", user: m[1] ?? "" };
  return null;
};

export interface Pending { readonly successes: Map<string, { lastMailedAt: number; suppressed: number }>; readonly failures: Map<string, { count: number; users: Set<string>; methods: Set<string> }>; mailsThisHour: { at: number; n: number }; lastFailureMail: number }
export const newPending = (): Pending => ({ successes: new Map(), failures: new Map(), mailsThisHour: { at: 0, n: 0 }, lastFailureMail: 0 });

export const REPEAT_WINDOW_MS: number = 30 * 60_000;
export const FAILURE_DIGEST_MS: number = 15 * 60_000;
export const MAX_SUCCESS_MAILS_PER_HOUR: number = 20;

export interface Outgoing { readonly label: string; readonly body: string }

const roleOf = (user: string): string => user === "s-device-oat" ? "look-only watcher account (no sudo)" : user === "s-device-ops" ? "operations account (can run the listed root commands)" : user === "root" ? "ROOT" : "a person's account";

// @satisfies 024-FR-016
/** A successful login. First one from a given user/address/method/key is mailed at once; repeats inside 30 minutes are only counted and reported with the next mail; at most 20 such mails an hour. */
export const onLogin = (p: Pending, e: LoginEvent & { readonly tag: "ok" | "ok-console" }, now: number, host: string): Outgoing | null => {
  const k = e.tag === "ok" ? `${e.user}|${e.from}|${e.method}|${e.key ?? ""}` : `console|${e.user}`;
  const s = p.successes.get(k);
  if (s !== undefined && now - s.lastMailedAt < REPEAT_WINDOW_MS) { s.suppressed++; return null; }
  if (now - p.mailsThisHour.at > 3600_000) p.mailsThisHour = { at: now, n: 0 };
  if (p.mailsThisHour.n >= MAX_SUCCESS_MAILS_PER_HOUR) { if (s !== undefined) s.suppressed++; else p.successes.set(k, { lastMailedAt: now - REPEAT_WINDOW_MS + 60_000, suppressed: 1 }); return null; }
  p.mailsThisHour.n++;
  const extra = s !== undefined && s.suppressed > 0 ? `\n${s.suppressed} more login(s) of the same kind since the last mail were counted, not mailed (they are in the journal).` : "";
  p.successes.set(k, { lastMailedAt: now, suppressed: 0 });
  const when = new Date(now).toISOString();
  const lines = e.tag === "ok"
    ? [`WHO:      ${e.user}  (${roleOf(e.user)})`, `FROM:     ${e.from}`, `HOW:      ssh, ${e.method}`, `KEY:      ${e.key ?? "none (not a key login)"}`, `TIME:     ${when}`, `MACHINE:  ${host}`]
    : [`WHO:      ${e.user}  (${roleOf(e.user)})`, "FROM:     the machine's own console (keyboard and screen)", "HOW:      console login", `TIME:     ${when}`, `MACHINE:  ${host}`];
  return { label: `LOGIN ${e.user}`, body: `Someone logged in to ${host}.\n\n${lines.join("\n")}${extra}\n\nIf this was not expected, look with: ssh s-device-oat@<address> device-oat logs. Passwords are never in this mail.` };
};

// @satisfies 024-FR-015
/** A failed login is only counted; `digest` mails at most one summary per 15 minutes. */
export const onFailure = (p: Pending, e: LoginEvent & { readonly tag: "failed" }): void => {
  const f = p.failures.get(e.from) ?? { count: 0, users: new Set<string>(), methods: new Set<string>() };
  f.count++; f.users.add(e.user); f.methods.add(e.method); p.failures.set(e.from, f);
};
export const digest = (p: Pending, now: number, host: string): Outgoing | null => {
  if (p.failures.size === 0 || now - p.lastFailureMail < FAILURE_DIGEST_MS) return null;
  const rows = [...p.failures.entries()].sort((a, b) => b[1].count - a[1].count);
  const total = rows.reduce((a, [, f]) => a + f.count, 0);
  const top = rows.slice(0, 8).map(([ip, f]) => `  ${ip}: ${f.count} attempt(s), user names tried: ${[...f.users].slice(0, 6).join(", ")}${f.users.size > 6 ? ", ..." : ""} (${[...f.methods].join(", ")})`);
  p.failures.clear(); p.lastFailureMail = now;
  return { label: "FAILED LOGINS", body: `${total} failed login attempt(s) on ${host} from ${rows.length} address(es) since the last summary.\n\n${top.join("\n")}${rows.length > 8 ? `\n  ... and ${rows.length - 8} more address(es)` : ""}\n\nThis is one summary at most every 15 minutes. Passwords tried are never recorded.` };
};
