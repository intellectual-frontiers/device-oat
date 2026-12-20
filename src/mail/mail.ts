/** Email: Cloudflare Email Service (REST) or SMTP via curl. Configuration is /etc/device-oat/mail.conf (KEY=VALUE). Secrets never go in logs. */
import { rm } from "node:fs/promises";
import { err, ok, type Result } from "../core/result.ts";
import { describeExecError, run } from "../core/exec.ts";

export type MailConfig =
  | { readonly tag: "cloudflare"; readonly accountId: string; readonly token: string; readonly apiBase: string; readonly from: string; readonly to: string; readonly prefix: string }
  | { readonly tag: "smtp"; readonly url: string; readonly user: string; readonly pass: string; readonly from: string; readonly to: string; readonly prefix: string };

export type MailError = { readonly tag: "not-configured"; readonly why: string } | { readonly tag: "send-failed"; readonly why: string };

export const parseMailConf = (text: string): Result<MailConfig, MailError> => {
  const kv: Record<string, string> = {};
  for (const line of text.replace(/^\uFEFF/, "").replace(/\r/g, "").split("\n")) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && m[1] !== undefined && m[2] !== undefined) kv[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
  }
  const to = kv["MAIL_TO"] ?? "", from = kv["MAIL_FROM"] ?? "", prefix = kv["MAIL_SUBJECT_PREFIX"] ?? "[device-oat]";
  if (/CHANGE-ME|example\.com/.test(text)) return err({ tag: "not-configured", why: "mail.conf still holds example values" });
  if (to === "" || from === "") return err({ tag: "not-configured", why: "mail.conf needs MAIL_TO and MAIL_FROM" });
  const token = kv["CF_API_TOKEN"] ?? "";
  if (token !== "") {
    const accountId = kv["CF_ACCOUNT_ID"] ?? "";
    if (accountId === "") return err({ tag: "not-configured", why: "CF_API_TOKEN set but CF_ACCOUNT_ID missing" });
    return ok({ tag: "cloudflare", accountId, token, apiBase: kv["CF_API_BASE"] || "https://api.cloudflare.com", from, to, prefix });
  }
  const url = kv["SMTP_URL"] ?? "";
  if (url === "") return err({ tag: "not-configured", why: "mail.conf has neither CF_API_TOKEN nor SMTP_URL" });
  return ok({ tag: "smtp", url, user: kv["SMTP_USER"] ?? "", pass: kv["SMTP_PASS"] ?? "", from, to, prefix });
};

export interface Attachment { readonly filename: string; readonly contentType: string; readonly contentBase64: string }

export const send = async (cfg: MailConfig, subject: string, text: string, attachments: readonly Attachment[] = []): Promise<Result<string, MailError>> => {
  const subj = `${cfg.prefix} ${subject}`;
  switch (cfg.tag) {
    case "cloudflare": {
      try {
        const res = await fetch(`${cfg.apiBase}/client/v4/accounts/${cfg.accountId}/email/sending/send`, {
          method: "POST", headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(60_000),
          body: JSON.stringify({ from: cfg.from, to: cfg.to, subject: subj, text, ...(attachments.length > 0 ? { attachments: attachments.map((a) => ({ filename: a.filename, type: a.contentType, content: a.contentBase64 })) } : {}) }),
        });
        const body = (await res.json().catch(() => ({}))) as { success?: boolean; errors?: { message?: string }[] };
        return res.ok && body.success === true ? ok(`mail sent to ${cfg.to}`) : err({ tag: "send-failed", why: `HTTP ${res.status}: ${(body.errors ?? []).map((e) => e.message ?? "").join("; ")}` });
      } catch (e: unknown) { return err({ tag: "send-failed", why: e instanceof Error ? e.message : String(e) }); }
    }
    case "smtp": {
      const msg = `From: ${cfg.from}\r\nTo: ${cfg.to}\r\nSubject: ${subj}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}\r\n`;
      const tmp = `/tmp/device-oat-mail-${process.pid}-${Date.now()}.eml`;
      await Bun.write(tmp, msg);
      const args = ["--silent", "--show-error", "--max-time", "60", "--url", cfg.url, "--mail-from", cfg.from, "--mail-rcpt", cfg.to, "--upload-file", tmp, ...(cfg.user !== "" ? ["--user", `${cfg.user}:${cfg.pass}`] : [])];
      const r = await run("curl", args, { timeoutMs: 70_000 });
      await rm(tmp, { force: true });
      if (r.tag === "err") return err({ tag: "send-failed", why: describeExecError(r.error) });
      return r.value.code === 0 ? ok(`mail sent to ${cfg.to}`) : err({ tag: "send-failed", why: r.value.stderr.trim().slice(0, 200) });
    }
  }
};
