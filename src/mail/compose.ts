import { readinessNow, type ReadinessNow } from "../readiness/now.ts";
import { defaultPaths } from "../core/paths.ts";
import { biosLine, readFirmwareFacts } from "../collect/firmware-facts.ts";
/** Email composition: every device-ops mail is a simple, table-based HTML message (Gmail and Outlook safe: inline styles, no scripts, no external images, no flex/grid)
 *  with a plain-text fallback, and every mail carries the machine's identity and how to reach it, so an alert makes sense on its own. Pure except `captureCtx`. */
import { ACCOUNT } from "../update/sudoers.ts";
import { factFromFile } from "../compliance/extra.ts";
import { TLS_CERT, type TlsInfo, fingerprintOf, readTlsInfo } from "../install/tls.ts";
import { networkInterfaces, hostname } from "node:os";
import { readFileSync } from "node:fs";

/** The SHA-256 fingerprint of the certificate device-query answers TLS with, empty where there is none or it cannot be read. */
const dbTlsFingerprint = (): string => { try { return fingerprintOf(readFileSync(TLS_CERT, "utf8")); } catch { return ""; } };

export interface Ctx { readonly machineId?: string; readonly host: string; readonly model: string; readonly serial: string; readonly mac: string; readonly fingerprint: string; readonly dbTlsFingerprint?: string; readonly dbTls?: TlsInfo; readonly bios: string; readonly at: string; /** The device's readiness state (spec 033), when a run has made one. */ readonly readiness?: ReadinessNow }
export type Tone = "ok" | "warn" | "bad" | "info";

const dmi = (f: string): string => { try { const v = readFileSync(`/sys/class/dmi/id/${f}`, "utf8").trim(); if (v !== "") return v; } catch { /* root only */ } return factFromFile(f); };   // the account cannot read the serial: root leaves it in machine-facts.json
let cached: Ctx | null = null;
/** Who this machine is. Captured when a message is queued (the network may not be up yet); the address is filled in when it is sent. */
export const captureCtx = (): Ctx => {
  const withReadiness = (c: Ctx): Ctx => { const r = readinessNow(defaultPaths().var); return { ...c, at: new Date().toISOString(), ...(r === null ? {} : { readiness: r }) }; };
  if (cached !== null) return withReadiness(cached);
  const nic = Object.values(networkInterfaces()).flatMap((l) => l ?? []).find((a) => !a.internal && a.mac !== "00:00:00:00:00:00");
  const fp = (() => { try { const r = Bun.spawnSync(["ssh-keygen", "-lf", "/etc/ssh/ssh_host_ed25519_key.pub"], { stdout: "pipe", stderr: "ignore", timeout: 3000 }); return r.stdout.toString().trim().split(" ")[1] ?? ""; } catch { return ""; } })();
  cached = { machineId: (() => { try { return readFileSync("/etc/machine-id", "utf8").trim(); } catch { return ""; } })(), host: process.env["OAT_HOST"] ?? hostname(), model: `${dmi("sys_vendor")} ${dmi("product_name")}`.trim(), serial: /^(none|default|tobefilled|systemserial|notspecified|unknown|0+$|123456789)/.test(dmi("product_serial").toLowerCase().replace(/[^a-z0-9]/g, "")) ? "" : dmi("product_serial"), mac: nic?.mac ?? "", fingerprint: fp, dbTlsFingerprint: dbTlsFingerprint(), dbTls: readTlsInfo(), bios: biosLine(readFirmwareFacts()), at: "" };
  return withReadiness(cached);
};
/** Address of the interface that carries the default route, or "" when there is none (read from /proc/net/route). */
const defaultIface = (): string => { try { for (const l of readFileSync("/proc/net/route", "utf8").split("\n").slice(1)) { const f = l.split(/\s+/); if (f[1] === "00000000" && f[0] !== undefined && f[0] !== "") return f[0]; } } catch { /* no routing table */ } return ""; };
/** Non-loopback IPv4 addresses, the one on the default-route interface first, no duplicates: the address a person should use comes first. */
export const liveAddresses = (): readonly string[] => {
  const di = defaultIface(); const all = Object.entries(networkInterfaces()).flatMap(([n, l]) => (l ?? []).filter((a) => !a.internal && a.family === "IPv4").map((a) => ({ n, a: a.address })));
  return [...new Set([...all.filter((x) => x.n === di), ...all.filter((x) => x.n !== di)].map((x) => x.a))];
};

export const toneOf = (subject: string): Tone => {
  const s = subject.toUpperCase();
  if (/RETIRE|CRASH|FAIL|STOPPED|PAUSED|NOT RECEIVING|REJECTED|NOT POSSIBLE|UNSTABLE|ERROR/.test(s)) return "bad";
  if (/CAUTION|WARN|EASING|HEAT|REDUCED|NOT PROVEN|COOLING|NEW DISK/.test(s)) return "warn";
  if (/READY|STARTED|FIRST BOOT|PROGRESS|START:|INSTALL STARTED|INSTALL FINISHED|SIMULATED/.test(s)) return "info";
  if (/REUSE|ACCEPT|PASSED|\bOK\b/.test(s)) return "ok";
  return "info";
};
const COLOR: Record<Tone, { readonly band: string; readonly soft: string; readonly word: string }> = {
  ok: { band: "#1e8e3e", soft: "#e6f4ea", word: "ALL GOOD" }, warn: { band: "#b06000", soft: "#fef7e0", word: "ATTENTION" },
  bad: { band: "#c5221f", soft: "#fce8e6", word: "PROBLEM" }, info: { band: "#1a73e8", soft: "#e8f0fe", word: "INFO" },
};

/** A body typed on a command line often carries a literal backslash-n (shells do not expand it): turn it into a real line break. */
export const normaliseBody = (b: string): string => b.replace(/\\r\\n|\\n/g, "\n").replace(/\\t/g, "  ");

export const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const MONO = "font-family:Consolas,'Courier New',monospace;font-size:13px;";
const SANS = "font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";

/** Plain-text body to HTML blocks: ALL-CAPS or numbered lines become headings, indented blocks become code boxes, the rest paragraphs. */
export const bodyToHtml = (body: string): string => {
  const blocks = body.replace(/\r/g, "").split(/\n{2,}/).map((b) => b.replace(/^\n+|\n+$/g, "")).filter((b) => b.trim() !== "");
  return blocks.map((b) => {
    const lines = b.split("\n");
    const lead = /^(\d+\.\s+[A-Z][A-Z0-9 ]{3,}?)[.:]\s+(\S.*)$/.exec((lines[0] ?? "").trim());   // "3. LET AN AI WATCH IT. Paste ..." : heading, then the sentence
    if (lead !== null) lines.splice(0, 1, lead[1] ?? "", lead[2] ?? "");
    const first = (lines[0] ?? "").trim();
    const isHeading = /^(\d+\.\s+)?[A-Z][A-Z0-9 .,'/():+-]{4,}$/.test(first) && first.length < 70;
    const rest = isHeading ? lines.slice(1) : lines;
    const head = isHeading ? `<tr><td style="${SANS}padding:18px 24px 4px 24px;font-size:13px;letter-spacing:.6px;font-weight:700;color:#5f6368;">${esc(first)}</td></tr>` : "";
    if (rest.length === 0) return head;
    const code = rest.every((l) => /^\s{2,}\S/.test(l) || l.trim() === "");
    const inner = code
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#f1f3f4" style="${MONO}background:#f1f3f4;border-radius:6px;padding:10px 12px;color:#202124;white-space:pre-wrap;word-break:break-word;">${esc(rest.map((l) => l.replace(/^ {2}/, "")).join("\n"))}</td></tr></table>`
      : `<div style="${SANS}font-size:15px;line-height:22px;color:#202124;">${esc(rest.join("\n")).replace(/\n/g, "<br>")}</div>`;
    return `${head}<tr><td style="padding:6px 24px 8px 24px;">${inner}</td></tr>`;
  }).join("");
};

const row = (k: string, v: string, mono = false): string => v === "" ? "" : `<tr><td style="${SANS}font-size:13px;color:#5f6368;padding:4px 12px 4px 0;vertical-align:top;white-space:nowrap;">${esc(k)}</td><td style="${mono ? MONO : SANS}font-size:14px;color:#202124;padding:4px 0;word-break:break-all;">${esc(v)}</td></tr>`;

/** Plain-words explanation that opens every email: what happened, what it means, what to do. Written for someone with no technical background. */
export interface Lead { readonly what: string; readonly steps: readonly string[] }
export const leadFor = (subject: string): Lead | null => {
  const s = subject.toUpperCase();
  const L = (what: string, ...steps: string[]): Lead => ({ what, steps });
  if (/TRIAGE STARTED/.test(s)) return L("The tests have started. The computer is checking itself and will switch itself off when it is finished (usually 1 to 3 hours).", "Leave it alone and keep it plugged in.", "You will get one more email with the result.");
  if (/PROGRESS/.test(s)) return L("The tests are still running. This is only a check-in.", "Nothing to do. If these emails stop coming, the computer may have frozen or lost power.");
  if (/RETEST COOLING/.test(s)) return L("The computer got too hot, so the tests were stopped to protect it. The computer itself may be fine.", "Clean dust out of the fan and air vents, and make sure air can flow around it.", "Then run the test again.");
  if (/RETIRE/.test(s)) return L("The computer did NOT pass. Something in it is faulty or unreliable.", "Do not use it for anything important.", "The details below say what failed.");
  if (/CAUTION|WARN/.test(s)) return L("The computer passed, but with warnings. It works, but something is not perfect.", "Read the list below. Use the computer for light, unimportant jobs, or ask a technical person to look.");
  if (/REUSE NEW DISK/.test(s)) return L("The computer is fine, but its storage drive is worn or faulty.", "Replace the drive, then the computer can be used.");
  if (/REUSE|ACCEPT|PASSED/.test(s) && !/FAIL/.test(s)) return L("The computer passed all its tests. It is safe to use.", "Nothing more to do.");
  if (/CRASH/.test(s)) return L("The computer switched off or froze by itself while it was being tested, then started again.", "Check that the power cable is firmly plugged in and the power socket works.", "If it keeps happening, the computer is unreliable: do not use it for anything important.");
  if (/EASING/.test(s)) return L("The computer got warm, so the test slowed itself down to protect it. Nothing is broken.", "Nothing to do now. If this happens a lot, clean the dust out of the fan and vents.");
  if (/PAUSED FOR HEAT/.test(s)) return L("The computer got very hot, so the test paused until it cooled down.", "Check the fan is spinning and the vents are not blocked or dusty.");
  if (/INSTALL NOT POSSIBLE|INSTALL FAILED|INSTALL REFUSED/.test(s)) return L("The computer could not be set up. This does not yet mean it is broken.", "Read the reason below. Often it is a loose cable or a setting in the computer's start-up screen.");
  return null;
};

export interface Rendered { readonly text: string; readonly html: string }

/** `subject` is the label first ("TRIAGE STARTED | model | serial | ip"); the machine card and the ssh block are added to every message. */
export const renderMail = (subject: string, body: string, ctx: Ctx, ips: readonly string[], tag: { readonly type: string; readonly id: string } | null = null): Rendered => {
  const tone = toneOf(subject); const c = COLOR[tone];
  const title = subject.split(" | ")[0] ?? subject;
  const ip = ips[0] ?? "";
  const lead = leadFor(subject);
  const leadHtml = lead === null ? "" : `<tr><td style="padding:18px 24px 6px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${c.soft}" style="background:${c.soft};border-radius:8px;"><tr><td style="${SANS}padding:14px 16px;"><div style="font-size:12px;letter-spacing:.6px;font-weight:700;color:#5f6368;padding-bottom:6px;">IN PLAIN WORDS</div><div style="font-size:17px;line-height:25px;color:#202124;font-weight:600;">${esc(lead.what)}</div>${lead.steps.length === 0 ? "" : `<div style="font-size:12px;letter-spacing:.6px;font-weight:700;color:#5f6368;padding:12px 0 4px 0;">WHAT TO DO</div>${lead.steps.map((st, i) => `<div style="font-size:15px;line-height:23px;color:#202124;padding:2px 0;"><b>${i + 1}.</b> ${esc(st)}</div>`).join("")}`}</td></tr></table></td></tr>${body.trim() === "" ? "" : `<tr><td align="left" style="${SANS}padding:14px 24px 2px 24px;font-size:12px;letter-spacing:.6px;font-weight:700;color:#5f6368;text-align:left;">DETAILS <span style="font-weight:400;letter-spacing:0;">(for technical people)</span></td></tr>`}`;
  const host = ctx.host; const target = ip !== "" ? ip : `${host}.local`;
  const access = [
    `ssh ${ACCOUNT}@${target} device-ops oat status`,
  ];
  const dbLine = (ctx.dbTlsFingerprint ?? "") === "" ? "" : `device-query (read-only SQL, for DBeaver or psql): host ${target}, port 5433, database device, user device; certificate SHA-256 ${ctx.dbTlsFingerprint}. Get the password and the certificate with: ssh s-prime@${target} sudo device-ops root db-access. In DBeaver: new PostgreSQL connection, SSL tab, mode verify-full, CA certificate = the saved certificate (or tunnel: ssh -N -L 15433:127.0.0.1:5433 s-prime@${target} and connect to 127.0.0.1:15433). Steps: README section "Open it in DBeaver (or psql) from another machine" (github.com/intellectual-frontiers/device-ops).`;
  const text = [
    `${c.word}: ${title}`, "", ...(lead === null ? [] : ["IN PLAIN WORDS", `  ${lead.what}`, ...(lead.steps.length === 0 ? [] : ["", "WHAT TO DO", ...lead.steps.map((st, i) => `  ${i + 1}. ${st}`)]), "", "DETAILS (for technical people)"]), body.trim(), "", "-- THIS MACHINE --",
    `name:    ${host}${ip !== "" ? "" : "  (no address yet)"}`, `address: ${ips.length > 0 ? ips.join(", ") : "none yet; try " + host + ".local"}`, `model:   ${ctx.model || "unknown"}`, `serial:  ${ctx.serial || "unknown"}`, `mac:     ${ctx.mac || "unknown"}`, `bios:    ${ctx.bios || "unknown"}`, ...(ctx.readiness === undefined ? [] : [`readiness: ${ctx.readiness.overall.toUpperCase()} (${ctx.readiness.components.map((x) => `${x.component} ${x.state}`).join(", ")}) as of ${ctx.readiness.at}`]),
    ...(ctx.fingerprint !== "" ? [`ssh host key: ${ctx.fingerprint}  (check it on first connect)`] : []), "", "-- HOW TO REACH IT (only if you want to look inside) --", "  Open a terminal (Windows Terminal, Terminal or PowerShell) on a computer on the same network and paste:", ...access.map((l) => `  ${l}`), "  Once logged in, type: device-ops oat top   (and to browse the telemetry traces, metrics and logs: device-ops otel)", "", `Sent ${ctx.at} by device-ops. Automated message; the machine does not read replies.`,
    ...(dbLine === "" ? [] : ["", dbLine]),
    ...(tag === null ? [] : [`Message type ${tag.type}, id ${tag.id}. The same message in machine-readable form is the attachment fleet-message.json.`]),
  ].join("\n");
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f1f3f4;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f1f3f4" style="background:#f1f3f4;"><tr><td align="center" style="padding:20px 8px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:600px;background:#ffffff;border-radius:10px;border:1px solid #dadce0;">
<tr><td bgcolor="${c.band}" style="${SANS}background:${c.band};border-radius:10px 10px 0 0;padding:18px 24px;color:#ffffff;"><div style="font-size:12px;letter-spacing:1px;font-weight:700;opacity:.9;">${c.word} &middot; DEVICE-OAT</div><div style="font-size:22px;line-height:28px;font-weight:700;padding-top:4px;">${esc(title)}</div><div style="font-size:14px;padding-top:6px;">${esc(host)}${ip !== "" ? ` &middot; ${esc(ip)}` : ""}${ctx.model ? ` &middot; ${esc(ctx.model)}` : ""}</div></td></tr>
${leadHtml}${bodyToHtml(body)}${ctx.readiness === undefined ? "" : `<tr><td style="${SANS}padding:10px 24px 0 24px;font-size:13px;color:#5f6368;"><b>Readiness</b> ${esc(ctx.readiness.overall.toUpperCase())}: ${esc(ctx.readiness.components.map((x) => `${x.component} ${x.state}`).join(", "))}</td></tr>`}
<tr><td style="padding:16px 24px 4px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${c.soft}" style="background:${c.soft};border-radius:8px;"><tr><td style="padding:12px 16px;"><div style="${SANS}font-size:12px;letter-spacing:.6px;font-weight:700;color:#5f6368;padding-bottom:6px;">THIS MACHINE</div><table role="presentation" cellpadding="0" cellspacing="0" border="0">${row("Name", host)}${row("Address", ips.length > 0 ? ips.join(", ") : `none yet (try ${host}.local)`, true)}${row("Model", ctx.model)}${row("Serial", ctx.serial)}${row("BIOS / UEFI", ctx.bios, true)}${row("MAC", ctx.mac, true)}${row("SSH host key", ctx.fingerprint, true)}</table></td></tr></table></td></tr>
<tr><td style="${SANS}padding:14px 24px 2px 24px;font-size:12px;letter-spacing:.6px;font-weight:700;color:#5f6368;">HOW TO REACH IT <span style="font-weight:400;letter-spacing:0;">(only if you want to look inside)</span></td></tr><tr><td style="${SANS}padding:4px 24px 4px 24px;font-size:14px;line-height:21px;color:#3c4043;">Open a terminal (Windows Terminal, Terminal or PowerShell) on a computer on the same network and paste the first line. Once logged in, type <b>device-ops oat top</b> to see the live screen, or <b>device-ops otel</b> to browse the telemetry (traces, metrics, logs).</td></tr>
<tr><td style="padding:4px 24px 14px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#f1f3f4" style="${MONO}background:#f1f3f4;color:#202124;border:1px solid #dadce0;border-radius:6px;padding:12px 14px;white-space:pre-wrap;word-break:break-word;">${esc(access.join("\n"))}</td></tr></table></td></tr>
${dbLine === "" ? "" : `<tr><td style="${SANS}padding:2px 24px 14px 24px;font-size:13px;line-height:20px;color:#3c4043;"><b>Open its database in DBeaver:</b> ${esc(dbLine)}</td></tr>`}
<tr><td style="${SANS}padding:12px 24px 18px 24px;font-size:12px;color:#80868b;border-top:1px solid #e8eaed;">Sent ${esc(ctx.at)} by device-ops. Automated message; the machine does not read replies.${tag === null ? "" : `<br>Message type <span style="${MONO}">${esc(tag.type)}</span>, id <span style="${MONO}">${esc(tag.id)}</span>. The same message in machine-readable form is the attachment <b>fleet-message.json</b>.`}</td></tr>
</table></td></tr></table></body></html>`;
  return { text, html };
};
