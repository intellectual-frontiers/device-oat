/** Durable mail delivery. A message is written (fsynced) to the outbox before the first attempt and removed only after the
 *  service accepted it, so a power cut, a missing network or a crash never loses a verdict. */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { send, type MailConfig } from "./mail.ts";
import { captureCtx, liveAddresses, type Ctx } from "./compose.ts";
import { fleetMail, type Json } from "./fleet-message.ts";
import { openLedger } from "../ledger/ledger.ts";

/** Writes one line of `device_emails` for a mail that was sent or refused, so the ledger tells what the machine mailed. Never throws and never writes as root (a root-created ledger file would lock the account out); a mail that cannot be recorded is still sent. */
export const recordEmail = (varDir: string, subject: string, status: "sent" | "rejected"): boolean => {
  if (process.getuid?.() === 0) return false;
  try { const l = openLedger(join(varDir, "ledger.db")); try { l.addEmail(subject, status); } finally { l.close(); } return true; } catch { return false; }
};

export interface Queued { readonly subject: string; readonly body: string; readonly queuedAt: string; readonly id: string; readonly ephemeral?: boolean; readonly ctx?: Ctx; readonly data?: { readonly [k: string]: Json } }

export const outboxDir = (varDir: string): string => join(varDir, "outbox");

const fsyncDir = (dir: string): void => { try { const fd = openSync(dir, "r"); try { fsyncSync(fd); } finally { closeSync(fd); } } catch { /* best effort */ } };

/** Queue a message. Returns false (and the caller must show the text) if even the local disk refuses it. */
export const enqueue = (varDir: string, subject: string, body: string, ephemeral = false, data: { readonly [k: string]: Json } = {}): boolean => {
  try {
    const dir = outboxDir(varDir); mkdirSync(dir, { recursive: true, mode: 0o700 });
    const id = crypto.randomUUID();
    const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${id.slice(0, 8)}.json`;
    const tmp = join(dir, `.${name}.tmp`);
    const fd = openSync(tmp, "w", 0o600);
    try { writeSync(fd, JSON.stringify({ subject, body, queuedAt: new Date().toISOString(), id, ephemeral, ctx: captureCtx(), data } satisfies Queued)); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, join(dir, name)); fsyncDir(dir);
    return true;
  } catch { return false; }
};

export const pending = (varDir: string): readonly string[] => {
  try { return readdirSync(outboxDir(varDir)).filter((n) => n.endsWith(".json")).sort(); } catch { return []; }
};

/** Progress mails are worthless once the verdict exists: drop the ones still waiting. */
export const dropEphemeral = (varDir: string): number => {
  let n = 0;
  for (const name of pending(varDir)) {
    const path = join(outboxDir(varDir), name);
    try { if ((JSON.parse(readFileSync(path, "utf8")) as Queued).ephemeral === true) { rmSync(path, { force: true }); n++; } } catch { /* leave it */ }
  }
  return n;
};

export type FlushResult = { readonly waiting: number; readonly rejected: readonly string[] };

/** One pass over the outbox. `rejected` lists permanent failures (bad token, unverified sender): retrying cannot help. */
export const flush = async (varDir: string, mail: MailConfig, log: (m: string) => void, expand: (subject: string) => string = (x) => x): Promise<FlushResult> => {
  let waiting = 0; const rejected: string[] = [];
  for (const name of pending(varDir)) {
    const path = join(outboxDir(varDir), name);
    let q: Queued;
    try { q = JSON.parse(readFileSync(path, "utf8")) as Queued; } catch { try { if (existsSync(path)) renameSync(path, `${path}.bad`); } catch { /* another sender took the file in the meantime */ } continue; }   // unreadable files are kept for inspection, never silently deleted; one that another sender already sent and removed is simply gone
    const subject = expand(q.subject);
    const ctx = q.ctx ?? captureCtx(), addrs = liveAddresses();   // the address is the one the machine has NOW
    const m = fleetMail({ messageId: q.id, subject, body: q.body, queuedAt: q.queuedAt, ctx, addresses: addrs, ...(q.data === undefined ? {} : { data: q.data }) }, new Date().toISOString());   // text, HTML and JSON from one source
    const r = await send(mail, subject, m.text, m.attachments, m.html);
    if (r.tag === "ok") { rmSync(path, { force: true }); try { writeFileSync(join(varDir, "mail.last-sent"), `${new Date().toISOString()}\n`); } catch { /* the marker is a convenience */ } recordEmail(varDir, subject, "sent"); log(`email sent: ${subject}`); }
    else if (r.error.tag === "send-failed" && r.error.permanent) { rejected.push(r.error.why); recordEmail(varDir, subject, "rejected"); log(`email REJECTED (retrying cannot help): ${subject}: ${r.error.why}`); }
    else { waiting++; log(`email not sent (will retry): ${subject}: ${r.error.why}`); }
  }
  return { waiting, rejected };
};

export type Delivery = "sent" | "rejected" | "no-mail-config" | "gave-up";

/** Queue, then try until accepted. With `patienceMs` > 0 it keeps retrying (every `pauseMs`) up to that long; permanent rejections stop at once. */
export const deliver = async (varDir: string, mail: MailConfig | null, subject: string, body: string, log: (m: string) => void, patienceMs: number, pauseMs = 30_000, opts: { ephemeral?: boolean; expand?: (s: string) => string; data?: { readonly [k: string]: Json } } = {}): Promise<Delivery> => {
  if (!enqueue(varDir, subject, body, opts.ephemeral === true, opts.data ?? {})) log(`COULD NOT QUEUE EMAIL (disk refuses writes): ${subject}\n${body}`);
  if (mail === null) { log("no usable mail.conf: message kept in the outbox only"); return "no-mail-config"; }
  const t0 = Date.now();
  for (;;) {
    const r = await flush(varDir, mail, log, opts.expand);
    if (r.rejected.length > 0) return "rejected";
    if (r.waiting === 0) return "sent";
    if (Date.now() - t0 >= patienceMs) return "gave-up";
    await Bun.sleep(pauseMs);
  }
};
