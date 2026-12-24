/** One short mail from a scheduled or privileged command (update, rollback, scheduled-run failure). Queued first, so nothing is lost when the relay is down. */
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { type Paths } from "../core/paths.ts";
import { parseMailConf } from "../mail/mail.ts";
import { deliver } from "../mail/outbox.ts";
import type { Json } from "../mail/fleet-message.ts";
import { subjectFor } from "../mail/subject.ts";
import { liveAddresses } from "../mail/compose.ts";

/** `data` is the typed record that rides in the mail's fleet-message.json (for example `{ complianceReport }`). */
export const sendNotice = async (paths: Paths, label: string, body: string, data: { readonly [k: string]: Json } = {}): Promise<void> => {
  const mail = (() => { try { const c = parseMailConf(readFileSync(paths.mailConf, "utf8")); return c.tag === "ok" ? c.value : null; } catch { return null; } })();
  await deliver(paths.var, mail, subjectFor(label, hostname(), liveAddresses()), body, () => undefined, 0, 30_000, { data });
};
