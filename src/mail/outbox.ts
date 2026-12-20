/** Durable mail delivery. A message is written to the outbox before the first attempt and removed only after the
 *  service accepted it, so a power cut, a missing network or a crash never loses a verdict. */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { send, type MailConfig } from "./mail.ts";

export interface Queued { readonly subject: string; readonly body: string; readonly queuedAt: string }

export const outboxDir = (varDir: string): string => join(varDir, "outbox");

export const enqueue = (varDir: string, subject: string, body: string): string => {
  const dir = outboxDir(varDir); mkdirSync(dir, { recursive: true });
  const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${Math.random().toString(36).slice(2, 8)}.json`;
  const tmp = join(dir, `.${name}.tmp`);
  writeFileSync(tmp, JSON.stringify({ subject, body, queuedAt: new Date().toISOString() } satisfies Queued));
  Bun.spawnSync(["mv", tmp, join(dir, name)]);   // atomic rename: a half-written file is never picked up
  return name;
};

export const pending = (varDir: string): readonly string[] => {
  try { return readdirSync(outboxDir(varDir)).filter((n) => n.endsWith(".json")).sort(); } catch { return []; }
};

/** One pass over the outbox. Returns how many are still waiting. */
export const flush = async (varDir: string, mail: MailConfig, log: (m: string) => void): Promise<number> => {
  let left = 0;
  for (const name of pending(varDir)) {
    const path = join(outboxDir(varDir), name);
    let q: Queued;
    try { q = JSON.parse(readFileSync(path, "utf8")) as Queued; } catch { rmSync(path, { force: true }); continue; }
    const r = await send(mail, q.subject, q.body);
    if (r.tag === "ok") { rmSync(path, { force: true }); log(`email sent: ${q.subject}`); }
    else { left++; log(`email not sent (will retry): ${q.subject}: ${r.error.why}`); }
  }
  return left;
};

/** Queue, then keep trying until accepted. `forever` blocks (with a pause) so the caller cannot power off first. */
export const deliver = async (varDir: string, mail: MailConfig | null, subject: string, body: string, log: (m: string) => void, forever: boolean, pauseMs = 30_000): Promise<boolean> => {
  enqueue(varDir, subject, body);
  if (mail === null) { log("no mail.conf: message kept in the outbox only"); return false; }
  for (;;) {
    if ((await flush(varDir, mail, log)) === 0) return true;
    if (!forever) return false;
    await Bun.sleep(pauseMs);
  }
};
