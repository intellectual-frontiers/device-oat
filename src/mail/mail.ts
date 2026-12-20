/** Email: Cloudflare Email Service (REST) or SMTP via curl. Configuration is /etc/device-oat/mail.conf (KEY=VALUE). Secrets never go in logs. */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { err, ok, type Result } from "../core/result.ts";
import { describeExecError, run } from "../core/exec.ts";

export type MailConfig =
  | { readonly tag: "cloudflare"; readonly accountId: string; readonly token: string; readonly apiBase: string; readonly from: string; readonly to: string; readonly prefix: string }
  | { readonly tag: "smtp"; readonly url: string; readonly user: string; readonly pass: string; readonly from: string; readonly to: string; readonly prefix: string };

export type MailError = { readonly tag: "not-configured"; readonly why: string } | { readonly tag: "send-failed"; readonly why: string; readonly permanent: boolean };

/** Sender identity (owner, 2026-12-20): "Device OAT Service <s-device-oat@erga.fyi>" with subject prefix "[Device OAT] ".
 *  Sticks written earlier carry the old values (device-oat@erga.fyi, "[device-oat]"); they are mapped, so no stick has to be rewritten for this. */
export const LEGACY_FROM = "device-oat@erga.fyi", NEW_FROM = "s-device-oat@erga.fyi", SENDER_NAME = "Device OAT Service", DEFAULT_PREFIX = "[Device OAT]";
export const bareAddress = (from: string): string => from.replace(/^.*<|>.*$/g, "").trim();
export const senderIdentity = (from: string, prefix: string): { readonly from: string; readonly prefix: string } => {
  const addr = bareAddress(from); const name = /^\s*"?([^"<]+?)"?\s*</.exec(from)?.[1]?.trim() ?? "";
  const address = addr.toLowerCase() === LEGACY_FROM ? NEW_FROM : addr;
  const display = name === "" || name.toLowerCase() === "device-oat" ? SENDER_NAME : name;
  const p = prefix.trim() === "" || prefix.trim().toLowerCase() === "[device-oat]" ? DEFAULT_PREFIX : prefix.trim();
  return { from: `${display} <${address}>`, prefix: p };
};

export const parseMailConf = (text: string): Result<MailConfig, MailError> => {
  const kv: Record<string, string> = {};
  for (const line of text.replace(/^\uFEFF/, "").replace(/\r/g, "").split("\n")) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && m[1] !== undefined && m[2] !== undefined) kv[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
  }
  const to = kv["MAIL_TO"] ?? "", from = kv["MAIL_FROM"] ?? "", rawPrefix = kv["MAIL_SUBJECT_PREFIX"] ?? DEFAULT_PREFIX;
  if (to === "" || from === "") return err({ tag: "not-configured", why: "mail.conf needs MAIL_TO and MAIL_FROM" });
  const id = senderIdentity(from, rawPrefix); const prefix = id.prefix;
  const placeholder = (v: string): boolean => /CHANGE-ME|\.invalid$|@example\.|your-/i.test(v);
  if ([to, from, kv["CF_API_TOKEN"] ?? "", kv["CF_ACCOUNT_ID"] ?? "", kv["SMTP_URL"] ?? ""].some(placeholder)) return err({ tag: "not-configured", why: "mail.conf still holds example values" });
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to.replace(/^.*<|>$/g, ""))) return err({ tag: "not-configured", why: "MAIL_TO is not an email address" });
  const token = kv["CF_API_TOKEN"] ?? "";
  if (token !== "") {
    const accountId = kv["CF_ACCOUNT_ID"] ?? "";
    if (accountId === "") return err({ tag: "not-configured", why: "CF_API_TOKEN set but CF_ACCOUNT_ID missing" });
    return ok({ tag: "cloudflare", accountId, token, apiBase: (kv["CF_API_BASE"] ?? "") !== "" && /^https:\/\//.test(kv["CF_API_BASE"] ?? "") || /^http:\/\/(127\.0\.0\.1|localhost)/.test(kv["CF_API_BASE"] ?? "") ? (kv["CF_API_BASE"] ?? "") : "https://api.cloudflare.com", from: id.from, to, prefix });
  }
  const url = kv["SMTP_URL"] ?? "";
  if (url === "") return err({ tag: "not-configured", why: "mail.conf has neither CF_API_TOKEN nor SMTP_URL" });
  return ok({ tag: "smtp", url, user: kv["SMTP_USER"] ?? "", pass: kv["SMTP_PASS"] ?? "", from: id.from, to, prefix });
};

export interface Attachment { readonly filename: string; readonly contentType: string; readonly contentBase64: string }

/** The RFC 5322 message sent over SMTP: plain text, or multipart/mixed with base64 attachments. Pure, so it is unit-tested. */
export const buildMessage = (cfg: { readonly from: string; readonly to: string }, subject: string, text: string, attachments: readonly Attachment[], id: string, date: string, html = ""): string => {
  const head = `From: ${cfg.from}\r\nTo: ${cfg.to}\r\nSubject: ${subject}\r\nDate: ${date}\r\nMessage-ID: <${id}>\r\nMIME-Version: 1.0\r\n`;
  const crlf = (s: string): string => s.replace(/\r?\n/g, "\r\n");
  if (html !== "" && attachments.length === 0) { const a = `oatalt-${id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 20)}`; return `${head}Content-Type: multipart/alternative; boundary="${a}"\r\n\r\n--${a}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n${crlf(text)}\r\n--${a}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n${crlf(html)}\r\n--${a}--\r\n`; }
  if (attachments.length === 0) return `${head}Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n${text.replace(/\r?\n/g, "\r\n")}\r\n`;
  const b = `oat-${id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 24)}`;
  const wrap = (s: string): string => s.replace(/(.{76})/g, "$1\r\n");
  const parts = attachments.map((a) => `--${b}\r\nContent-Type: ${a.contentType}; name="${a.filename.replace(/"/g, "")}"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="${a.filename.replace(/"/g, "")}"\r\n\r\n${wrap(a.contentBase64)}\r\n`).join("");
  return `${head}Content-Type: multipart/mixed; boundary="${b}"\r\n\r\n--${b}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n${text.replace(/\r?\n/g, "\r\n")}\r\n${parts}--${b}--\r\n`;
};

/** TLS is required whenever credentials are sent; a no-auth relay on a private network may be plain smtp://. */
export const smtpTlsArgs = (url: string, user: string): readonly string[] => (url.startsWith("smtps://") || user === "" ? [] : ["--ssl-reqd"]);

export const send = async (cfg: MailConfig, subject: string, text: string, attachments: readonly Attachment[] = [], html = ""): Promise<Result<string, MailError>> => {
  const subj = `${cfg.prefix} ${subject}`;
  switch (cfg.tag) {
    case "cloudflare": {
      try {
        const res = await fetch(`${cfg.apiBase}/client/v4/accounts/${cfg.accountId}/email/sending/send`, {
          method: "POST", headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(60_000),
          body: JSON.stringify({ from: cfg.from, to: cfg.to, subject: subj, text, ...(html !== "" ? { html } : {}), ...(attachments.length > 0 ? { attachments: attachments.map((a) => ({ filename: a.filename, type: a.contentType, content: a.contentBase64 })) } : {}) }),
        });
        const body = (await res.json().catch(() => ({}))) as { success?: boolean; errors?: { message?: string }[] };
        return res.ok && body.success === true ? ok(`mail sent to ${cfg.to}`) : err({ tag: "send-failed", why: `HTTP ${res.status}: ${(body.errors ?? []).map((e) => e.message ?? "").join("; ")}`, permanent: res.status >= 400 && res.status < 500 && ![408, 425, 429].includes(res.status) });
      } catch (e: unknown) { return err({ tag: "send-failed", why: e instanceof Error ? e.message : String(e), permanent: false }); }
    }
    case "smtp": {
      const id = `${crypto.randomUUID()}@device-oat`;
      const msg = buildMessage(cfg, subj, text, attachments, id, new Date().toUTCString().replace("GMT", "+0000"), html);
      const dir = mkdtempSync(join(tmpdir(), "oat-mail-")); chmodSync(dir, 0o700);
      const tmp = join(dir, "msg.eml");
      writeFileSync(tmp, msg, { mode: 0o600 });
      // credentials go to curl on stdin (-K -), never on its command line where `ps` would show them
      const conf = cfg.user !== "" ? `user = "${`${cfg.user}:${cfg.pass}`.replace(/["\\]/g, "\\$&")}"\n` : "";
      const args = ["--silent", "--show-error", "--max-time", "60", ...smtpTlsArgs(cfg.url, cfg.user), "--url", cfg.url, "--mail-from", bareAddress(cfg.from), "--mail-rcpt", cfg.to, "--upload-file", tmp, ...(conf !== "" ? ["-K", "-"] : [])];
      const r = await run("curl", args, { timeoutMs: 70_000, stdin: conf });
      rmSync(dir, { recursive: true, force: true });
      if (r.tag === "err") return err({ tag: "send-failed", why: describeExecError(r.error), permanent: false });
      return r.value.code === 0 ? ok(`mail sent to ${cfg.to}`) : err({ tag: "send-failed", why: r.value.stderr.trim().slice(0, 200), permanent: [67, 9].includes(r.value.code) });
    }
  }
};
