/** Email: every message is handed to the machine's own sendmail(8) (postfix, exim, msmtp, nullmailer all provide it); how it is relayed is that program's configuration, not ours. mail.conf (KEY=VALUE, in the account's ~/.config/device-ops) holds only who gets the mail and how it is labeled. */
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { err, ok, type Result } from "../core/result.ts";
import { describeExecError, run } from "../core/exec.ts";

export interface MailConfig { readonly from: string; readonly to: string; readonly prefix: string; readonly sendmail: string | null }   // sendmail: a path that overrides the one found on the machine (tests)

export type MailError = { readonly tag: "not-configured"; readonly why: string } | { readonly tag: "send-failed"; readonly why: string; readonly permanent: boolean };

/** Sender identity (owner, 2026-12-20): "Device Ops Service <device-ops@host>" with subject prefix "[Device Ops] ".
 */
export const SENDER_NAME = "Device Ops Service", DEFAULT_PREFIX = "[Device Ops]";
export const bareAddress = (from: string): string => from.replace(/^.*<|>.*$/g, "").trim();
export const senderIdentity = (from: string, prefix: string): { readonly from: string; readonly prefix: string } => {
  const addr = bareAddress(from); const name = /^\s*"?([^"<]+?)"?\s*</.exec(from)?.[1]?.trim() ?? "";
  const display = name === "" || name.toLowerCase() === "device-ops" ? SENDER_NAME : name;
  const p = prefix.trim() === "" ? DEFAULT_PREFIX : prefix.trim();
  return { from: `${display} <${addr}>`, prefix: p };
};

export const parseMailConf = (text: string): Result<MailConfig, MailError> => {
  const kv: Record<string, string> = {};
  for (const line of text.replace(/^\uFEFF/, "").replace(/\r/g, "").split("\n")) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && m[1] !== undefined && m[2] !== undefined) kv[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
  }
  const to = kv["MAIL_TO"] ?? "", rawPrefix = kv["MAIL_SUBJECT_PREFIX"] ?? DEFAULT_PREFIX;
  const from = kv["MAIL_FROM"] ?? `device-ops@${hostname()}`;
  if (to === "") return err({ tag: "not-configured", why: "mail.conf needs MAIL_TO" });
  const placeholder = (v: string): boolean => /CHANGE-ME|\.invalid$|@example\.|your-/i.test(v);
  if ([to, from].some(placeholder)) return err({ tag: "not-configured", why: "mail.conf still holds example values" });
  if (!/^[^\s@<>]+@[^\s@<>]+\.?[^\s@<>]*$/.test(to.replace(/^.*<|>$/g, ""))) return err({ tag: "not-configured", why: "MAIL_TO is not an email address" });
  const id = senderIdentity(from, rawPrefix);
  return ok({ from: id.from, to, prefix: id.prefix, sendmail: null });
};

export interface Attachment { readonly filename: string; readonly contentType: string; readonly contentBase64: string }

/** A text part: sent as 8bit when every line is short, otherwise as base64 (SMTP breaks lines over 998 bytes, which would corrupt long HTML or JSON lines). */
const textPart = (t: string): { readonly cte: string; readonly body: string } => {
  const body = t.replace(/\r?\n/g, "\r\n");
  return body.split("\r\n").some((l) => Buffer.byteLength(l, "utf8") > 900) ? { cte: "base64", body: Buffer.from(body, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n") } : { cte: "8bit", body };
};

/** The RFC 5322 message sent over SMTP: plain text, or multipart/mixed with base64 attachments. Pure, so it is unit-tested. */
export const buildMessage = (cfg: { readonly from: string; readonly to: string }, subject: string, text: string, attachments: readonly Attachment[], id: string, date: string, html = ""): string => {
  const head = `From: ${cfg.from}\r\nTo: ${cfg.to}\r\nSubject: ${subject}\r\nDate: ${date}\r\nMessage-ID: <${id}>\r\nMIME-Version: 1.0\r\n`;
  if (html !== "" && attachments.length === 0) { const a = `dopsalt-${id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 20)}`; return `${head}Content-Type: multipart/alternative; boundary="${a}"\r\n\r\n--${a}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: ${textPart(text).cte}\r\n\r\n${textPart(text).body}\r\n--${a}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: ${textPart(html).cte}\r\n\r\n${textPart(html).body}\r\n--${a}--\r\n`; }
  if (html !== "" && attachments.length > 0) {
    const b = `dops-${id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 24)}`, a = `dopsalt-${id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 20)}`;
    const wrap = (x: string): string => x.replace(/(.{76})/g, "$1\r\n");
    const parts = attachments.map((at) => `--${b}\r\nContent-Type: ${at.contentType}; name="${at.filename.replace(/"/g, "")}"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="${at.filename.replace(/"/g, "")}"\r\n\r\n${wrap(at.contentBase64)}\r\n`).join("");
    return `${head}Content-Type: multipart/mixed; boundary="${b}"\r\n\r\n--${b}\r\nContent-Type: multipart/alternative; boundary="${a}"\r\n\r\n--${a}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: ${textPart(text).cte}\r\n\r\n${textPart(text).body}\r\n--${a}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: ${textPart(html).cte}\r\n\r\n${textPart(html).body}\r\n--${a}--\r\n${parts}--${b}--\r\n`;
  }
  if (attachments.length === 0) return `${head}Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: ${textPart(text).cte}\r\n\r\n${textPart(text).body}\r\n`;
  const b = `dops-${id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 24)}`;
  const wrap = (s: string): string => s.replace(/(.{76})/g, "$1\r\n");
  const parts = attachments.map((a) => `--${b}\r\nContent-Type: ${a.contentType}; name="${a.filename.replace(/"/g, "")}"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="${a.filename.replace(/"/g, "")}"\r\n\r\n${wrap(a.contentBase64)}\r\n`).join("");
  return `${head}Content-Type: multipart/mixed; boundary="${b}"\r\n\r\n--${b}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: ${textPart(text).cte}\r\n\r\n${textPart(text).body}\r\n${parts}--${b}--\r\n`;
};

/** Where the machine's sendmail is, or null when it has no mail transport agent. */
export const findSendmail = (): string | null => ["/usr/sbin/sendmail", "/usr/lib/sendmail", "/usr/bin/sendmail"].find((p) => existsSync(p)) ?? null;

/** Hands the message to sendmail(8) on stdin (`-t -i`: recipients from the headers, a lone dot is not the end). Exit codes 64 to 78 are sendmail's "your message is wrong" codes and are permanent. */
export const send = async (cfg: MailConfig, subject: string, text: string, attachments: readonly Attachment[] = [], html = ""): Promise<Result<string, MailError>> => {
  const sm = cfg.sendmail ?? findSendmail();
  if (sm === null) return err({ tag: "send-failed", why: "this machine has no sendmail (install a mail transport agent such as postfix or msmtp)", permanent: false });
  const msg = buildMessage(cfg, `${cfg.prefix} ${subject}`, text, attachments, `${crypto.randomUUID()}@device-ops`, new Date().toUTCString().replace("GMT", "+0000"), html);
  const r = await run(sm, ["-t", "-i", "-f", bareAddress(cfg.from)], { timeoutMs: 70_000, stdin: msg });
  if (r.tag === "err") return err({ tag: "send-failed", why: describeExecError(r.error), permanent: false });
  return r.value.code === 0 ? ok(`mail handed to sendmail for ${cfg.to}`) : err({ tag: "send-failed", why: r.value.stderr.trim().slice(0, 200) || `sendmail exit ${r.value.code}`, permanent: r.value.code >= 64 && r.value.code <= 78 });
};
