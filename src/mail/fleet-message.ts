/** The structured twin of every fleet mail. The human HTML/text body and this JSON are built from the same source object (a `Queued` message plus the machine's identity), so they cannot drift.
 *  A mail watcher reads the attachment `fleet-message.json` and never parses the human text. The JSON Schema is shipped as schema/fleet-message.schema.json (generated from `fleetMessageSchema`; `bun src/mail/fleet-message.ts` rewrites it).
 *  Never holds secrets: only identity, labels, the body text and caller-supplied facts. */
import { readFileSync, writeFileSync } from "node:fs";
import { err, ok, type Result } from "../core/result.ts";
import { toneOf, leadFor, renderMail, type Ctx, type Tone } from "./compose.ts";
import type { Attachment } from "./mail.ts";
import { VERSION } from "../version.ts";
import { announcementOf, announcementSchema } from "../install/dbaccess.ts";
import { noTlsInfo } from "../install/tls.ts";
import { complianceReportSchema } from "../compliance/report.ts";
import { certificateRotatedSchema } from "../install/rotate.ts";
import { readinessChangeSchema } from "../readiness/report.ts";
import { readinessNowSchema } from "../readiness/now.ts";

export const FLEET_MESSAGE_SCHEMA_VERSION = 2;
export const FLEET_MESSAGE_FILENAME = "fleet-message.json";
export const FLEET_MESSAGE_CONTENT_TYPE = "application/vnd.fleet-message+json";

export type Json = string | number | boolean | null | readonly Json[] | { readonly [k: string]: Json };
export type Severity = Tone;


export type Category = "report" | "status" | "alert" | "audit-event" | "announcement";
export type Action = "none" | "review" | "act";
export type Audience = "any" | "operator" | "security";
/** What the message IS, readable without the human text. */
export interface Nature {
  /** Stable machine id of the message type, dotted, e.g. "device.interrogation.report". Route and handle by this. */
  readonly type: string;
  readonly category: Category;
  /** One sentence: what this message is for. */
  readonly purpose: string;
  /** Does anything have to be done? none = informational; review = a person or agent should look; act = something is wrong or waiting. */
  readonly action: Action;
  /** Who should read or act: any watcher, an operator, or whoever watches security events. */
  readonly audience: Audience;
  /** True when dropping the message loses nothing a later message does not repeat. */
  readonly safeToIgnore: boolean;
  /** True: handling the same messageId twice is harmless (every fleet message is keyed by messageId). */
  readonly safeToReprocess: boolean;
}
/** Which message and which device this belongs with. */
export interface Correlation {
  readonly subject: { readonly kind: "device"; readonly name: string; readonly machineId: string };
  /** Messages of one run or one thread of events share this id: the runId when there is one, else "<machineId>:<kind>". */
  readonly conversationId: string;
  /** The messageId of an earlier message this one follows up, or null. */
  readonly relatesTo: string | null;
  readonly runId: string | null;
}

interface Rule { readonly match: RegExp; readonly type: string; readonly category: Category; readonly purpose: string; readonly action: Action; readonly audience: Audience; readonly safeToIgnore: boolean }
const R = (match: RegExp, type: string, category: Category, purpose: string, action: Action, audience: Audience, safeToIgnore: boolean): Rule => ({ match, type, category, purpose, action, audience, safeToIgnore });
const CATALOG: readonly Rule[] = [
  R(/^POWER-CYCLE-STARTUP UNCLEAN/, "device.power-cycle.startup-unclean", "alert", "The machine started after a stop nobody commanded (power loss, reset, hang or panic); the body carries a quick triage.", "review", "operator", false),
  R(/^POWER-CYCLE-STARTUP/, "device.power-cycle.startup", "status", "The machine started after a commanded stop, or for the first time.", "none", "any", true),
  R(/^POWER-CYCLE-SHUTDOWN/, "device.power-cycle.shutdown", "status", "The machine was commanded to power off.", "none", "any", true),
  R(/^POWER-CYCLE-REBOOT/, "device.power-cycle.reboot", "status", "The machine was commanded to reboot.", "none", "any", true),
  R(/^COMPLIANCE REPORT/, "device.compliance.report", "report", "Evidence pushed after a compliance run: how many controls pass, fail or are unknown and which are not passing.", "none", "any", false),
  R(/^READINESS WORSE/, "device.readiness.worse", "alert", "A component of this machine moved to a worse readiness state (degraded, at-risk or failed); data.readiness says which and why.", "review", "operator", false),
  R(/^READINESS BETTER/, "device.readiness.better", "status", "A component of this machine moved to a better readiness state; data.readiness says which.", "none", "operator", true),
  R(/^CERTIFICATE ROTATED/, "device.certificate.rotated", "announcement", "The device made a new device-query certificate; it names the one it replaced so a gatherer that holds the old fingerprint can pin the new one.", "review", "operator", false),
  R(/^INTERROGATION/, "device.interrogation.report", "report", "A read-only look at the machine: hardware, disks, network, findings. Nothing was stress-tested.", "none", "any", false),
  R(/^LOGIN/, "device.login.audit", "audit-event", "Someone logged in to this machine (user, source, method).", "review", "security", false),
  R(/^DEVICE-OPS ROOT ACTION/, "device-ops.root-action.audit", "audit-event", "The operations account ran a root action; the result may follow in its own message.", "none", "security", false),
  R(/^UPGRADE DONE/, "device-ops.upgrade.done", "status", "device-ops was upgraded to a newer release on this machine.", "none", "operator", true),
  R(/^UPGRADE ROLLED BACK|^SELF-UPDATE ROLLED BACK/, "device-ops.upgrade.rolled-back", "alert", "An upgrade failed its check and the previous version was restored.", "review", "operator", false),
  R(/^UPGRADE REFUSED/, "device-ops.upgrade.refused", "alert", "An upgrade was refused (digest or check failed); nothing was changed.", "review", "operator", false),
  R(/^PACKAGE UPDATES/, "device.package-updates.status", "status", "The result of the package update run.", "none", "operator", true),
  R(/CRASH|RETIRE|FAIL|STOPPED|NOT POSSIBLE|NOT PROVEN|NO SIGN OF LIFE|TOO HOT|PAUSED/, "device.problem.alert", "alert", "Something is wrong on this machine and needs a person to look.", "act", "operator", false),
  R(/CAUTION|WARN|EASING|NEW DISK|ERROR/, "device.warning.alert", "alert", "The machine works but something is not perfect.", "review", "operator", false),
  R(/REUSE|ACCEPT|PASSED/, "device.verdict.report", "report", "The test verdict for this machine.", "none", "any", false),
  R(/READY|STARTED|FIRST BOOT|PROGRESS|INSTALL FINISHED|FINISHED|SIMULATED|VM ACCEPTANCE/, "device.progress.status", "status", "A progress or milestone notice from the machine's tests or install.", "none", "any", true),
];
/** Pure: the nature of a message from its subject label and severity; unknown labels fall back to a generic type by severity. */
export const natureOf = (label: string, severity: Severity): Nature => {
  const r = CATALOG.find((x) => x.match.test(label.toUpperCase()));
  if (r !== undefined) { const failing = (r.type === "device.compliance.report" && (severity === "warn" || severity === "bad")) || (r.type === "device.readiness.worse" && severity === "bad"); return { type: r.type, category: r.category, purpose: r.purpose, action: failing ? (r.type === "device.readiness.worse" ? "act" : "review") : r.action, audience: r.audience, safeToIgnore: r.safeToIgnore, safeToReprocess: true }; }
  const bad = severity === "bad", warn = severity === "warn";
  return { type: "device.message.status", category: bad || warn ? "alert" : "announcement", purpose: "A notice from the machine; the body says what it is.", action: bad ? "act" : warn ? "review" : "none", audience: "operator", safeToIgnore: !bad && !warn, safeToReprocess: true };
};

export interface FleetMessage {
  readonly schema: "fleet-message";
  readonly schemaVersion: typeof FLEET_MESSAGE_SCHEMA_VERSION;
  /** Unique per message; equals the id of the outbox entry. */
  readonly messageId: string;
  /** What kind of message this is: the subject label as a lower-case slug, e.g. "interrogation", "triage-started", "login". Stable names, no machine data. */
  readonly kind: string;
  /** The subject label as sent, e.g. "INTERROGATION 20261223T190226Z-4968". */
  readonly label: string;
  readonly severity: Severity;
  readonly nature: Nature;
  readonly correlation: Correlation;
  readonly queuedAt: string;
  readonly sentAt: string;
  readonly source: { readonly program: "device-ops"; readonly version: string };
  readonly machine: { readonly machineId: string; readonly name: string; readonly addresses: readonly string[]; readonly model: string; readonly serial: string; readonly mac: string; readonly bios: string; readonly sshHostKeyFingerprint: string };
  /** Plain words for people: what happened and what to do; null where the mail has none. */
  readonly summary: { readonly what: string; readonly steps: readonly string[] } | null;
  /** The body text exactly as in the human mail. */
  readonly body: string;
  /** Facts the sender attached, as typed key/value pairs (empty when the sender gave none). */
  readonly data: { readonly [k: string]: Json };
}

export const kindOf = (label: string): string => {
  const first = label.split(/[|:]/)[0] ?? label;
  const words = first.trim().toLowerCase().split(/\s+/).filter((w) => /^[a-z][a-z-]*$/.test(w));   // drop ids and numbers
  return words.length === 0 ? "message" : words.join("-");
};

export interface Source { readonly relatesTo?: string; readonly messageId: string; readonly subject: string; readonly body: string; readonly queuedAt: string; readonly ctx: Ctx; readonly addresses: readonly string[]; readonly data?: { readonly [k: string]: Json } }

/** Pure: the one object the human mail and the JSON attachment are both made from. */
export const toFleetMessage = (s: Source, sentAt: string): FleetMessage => {
  const label = s.subject.split(" | ")[0] ?? s.subject;
  const lead = leadFor(s.subject), severity = toneOf(s.subject), kind = kindOf(label);
  const tls = s.ctx.dbTls ?? { ...noTlsInfo, fingerprintSha256: s.ctx.dbTlsFingerprint ?? "" };
  const runId = typeof s.data?.["runId"] === "string" ? s.data["runId"] : null, machineId = s.ctx.machineId ?? "";
  return {
    schema: "fleet-message", schemaVersion: FLEET_MESSAGE_SCHEMA_VERSION, messageId: s.messageId, kind, label, severity, nature: natureOf(label, severity),
    correlation: { subject: { kind: "device", name: s.ctx.host, machineId }, conversationId: runId ?? `${machineId}:${kind}`, relatesTo: s.relatesTo ?? null, runId }, queuedAt: s.queuedAt, sentAt,
    source: { program: "device-ops", version: VERSION },
    machine: { machineId, name: s.ctx.host, addresses: s.addresses, model: s.ctx.model, serial: s.ctx.serial, mac: s.ctx.mac, bios: s.ctx.bios, sshHostKeyFingerprint: s.ctx.fingerprint },
    summary: lead === null ? null : { what: lead.what, steps: lead.steps },
    body: s.body.trim(), data: { ...(s.data ?? {}), ...(s.ctx.readiness === undefined ? {} : { readinessNow: { ...s.ctx.readiness, components: s.ctx.readiness.components.map((c) => ({ ...c })) } }), ...(tls.fingerprintSha256 === "" ? {} : { deviceQuery: { ...announcementOf(s.ctx.host, s.addresses[0] ?? "", tls) } }) },
  };
};

export const attachmentOf = (m: FleetMessage): Attachment => ({ filename: FLEET_MESSAGE_FILENAME, contentType: FLEET_MESSAGE_CONTENT_TYPE, contentBase64: Buffer.from(`${JSON.stringify(m, null, 2)}\n`, "utf8").toString("base64") });

/** Everything a fleet mail is made of, from one source: the plain-text alternative, the HTML body and the `fleet-message.json` attachment. Every sender uses this, so no mail lacks a part. */
export const fleetMail = (s: Source, sentAt: string): { readonly text: string; readonly html: string; readonly attachments: readonly Attachment[] } => {
  const fm = toFleetMessage(s, sentAt), r = renderMail(s.subject, s.body, s.ctx, s.addresses, { type: fm.nature.type, id: fm.messageId });
  return { text: r.text, html: r.html, attachments: [attachmentOf(fm)] };
};

/** The JSON Schema (draft 2020-12) of `FleetMessage`. */
const str: Json = { type: "string" };
export const fleetMessageSchema: { readonly [k: string]: Json } = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://github.com/intellectual-frontiers/device-ops/blob/main/schema/fleet-message.schema.json",
  title: "FleetMessage",
  description: "The structured twin of a fleet mail, attached as fleet-message.json. Read this instead of parsing the human text. Holds no secrets.",
  type: "object",
  additionalProperties: false,
  required: ["schema", "schemaVersion", "messageId", "kind", "label", "severity", "nature", "correlation", "queuedAt", "sentAt", "source", "machine", "summary", "body", "data"],
  properties: {
    schema: { const: "fleet-message" },
    schemaVersion: { const: FLEET_MESSAGE_SCHEMA_VERSION },
    messageId: { type: "string", minLength: 1 },
    kind: { type: "string", pattern: "^[a-z][a-z-]*$" },
    label: str,
    severity: { enum: ["ok", "warn", "bad", "info"] },
    nature: { type: "object", additionalProperties: false, required: ["type", "category", "purpose", "action", "audience", "safeToIgnore", "safeToReprocess"], properties: { type: { type: "string", pattern: "^[a-z][a-z0-9.-]*$", description: "Stable machine id of the message type; route by this." }, category: { enum: ["report", "status", "alert", "audit-event", "announcement"] }, purpose: { type: "string", description: "One sentence: what this message is for." }, action: { enum: ["none", "review", "act"], description: "none = informational; review = look at it; act = something is wrong or waiting." }, audience: { enum: ["any", "operator", "security"] }, safeToIgnore: { type: "boolean" }, safeToReprocess: { type: "boolean" } } },
    correlation: { type: "object", additionalProperties: false, required: ["subject", "conversationId", "relatesTo", "runId"], properties: { subject: { type: "object", additionalProperties: false, required: ["kind", "name", "machineId"], properties: { kind: { const: "device" }, name: { type: "string" }, machineId: { type: "string" } } }, conversationId: { type: "string" }, relatesTo: { oneOf: [{ type: "null" }, { type: "string" }] }, runId: { oneOf: [{ type: "null" }, { type: "string" }] } } },
    queuedAt: { type: "string", format: "date-time" },
    sentAt: { type: "string", format: "date-time" },
    source: { type: "object", additionalProperties: false, required: ["program", "version"], properties: { program: { const: "device-ops" }, version: str } },
    machine: { type: "object", additionalProperties: false, required: ["machineId", "name", "addresses", "model", "serial", "mac", "bios", "sshHostKeyFingerprint"], properties: { machineId: str, name: str, addresses: { type: "array", items: str }, model: str, serial: str, mac: str, bios: str, sshHostKeyFingerprint: str } },
    summary: { oneOf: [{ type: "null" }, { type: "object", additionalProperties: false, required: ["what", "steps"], properties: { what: str, steps: { type: "array", items: str } } }] },
    body: str,
    data: { type: "object", description: "Typed facts attached by the sender; values are JSON.", properties: { deviceQuery: announcementSchema, complianceReport: complianceReportSchema, certificateRotated: certificateRotatedSchema, readiness: readinessChangeSchema, readinessNow: readinessNowSchema } },
  },
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isJson = (v: unknown): v is Json => v === null || ["string", "number", "boolean"].includes(typeof v) || (Array.isArray(v) && v.every(isJson)) || (isObj(v) && Object.values(v).every(isJson));
const isJsonObject = (v: unknown): v is { readonly [k: string]: Json } => isObj(v) && isJson(v);
const catOf = (v: unknown): Category => (v === "report" || v === "alert" || v === "audit-event" || v === "announcement" ? v : "status");
const isStr = (v: unknown): v is string => typeof v === "string";
const strs = (v: unknown): v is readonly string[] => Array.isArray(v) && v.every(isStr);

/** Runtime check of an attachment's parsed JSON against the schema's rules; the error says which field is wrong. */
export const parseFleetMessage = (v: unknown): Result<FleetMessage, string> => {
  if (!isObj(v)) return err("not an object");
  if (v["schema"] !== "fleet-message") return err("schema must be \"fleet-message\"");
  if (v["schemaVersion"] !== FLEET_MESSAGE_SCHEMA_VERSION) return err(`unsupported schemaVersion ${String(v["schemaVersion"])}`);
  for (const k of ["messageId", "kind", "label", "queuedAt", "sentAt", "body"]) if (!isStr(v[k])) return err(`${k} must be a string`);
  if (!/^[a-z][a-z-]*$/.test(String(v["kind"]))) return err("kind must be a lower-case slug");
  if (!["ok", "warn", "bad", "info"].includes(String(v["severity"]))) return err("severity must be ok, warn, bad or info");
  const src = v["source"]; if (!isObj(src) || src["program"] !== "device-ops" || !isStr(src["version"])) return err("source is wrong");
  const m = v["machine"]; if (!isObj(m) || !["machineId", "name", "model", "serial", "mac", "bios", "sshHostKeyFingerprint"].every((k) => isStr(m[k])) || !strs(m["addresses"])) return err("machine is wrong");
  const nat = v["nature"]; if (!isObj(nat) || !["type", "purpose"].every((k) => isStr(nat[k])) || !["report", "status", "alert", "audit-event", "announcement"].includes(String(nat["category"])) || !["none", "review", "act"].includes(String(nat["action"])) || !["any", "operator", "security"].includes(String(nat["audience"])) || typeof nat["safeToIgnore"] !== "boolean" || typeof nat["safeToReprocess"] !== "boolean") return err("nature is wrong");
  const cor = v["correlation"]; const subj = isObj(cor) ? cor["subject"] : null; if (!isObj(cor) || !isObj(subj) || subj["kind"] !== "device" || !isStr(subj["name"]) || !isStr(subj["machineId"]) || !isStr(cor["conversationId"]) || !(cor["relatesTo"] === null || isStr(cor["relatesTo"])) || !(cor["runId"] === null || isStr(cor["runId"]))) return err("correlation is wrong");
  const sm = v["summary"]; if (sm !== null && (!isObj(sm) || !isStr(sm["what"]) || !strs(sm["steps"]))) return err("summary is wrong");
  const data = v["data"]; if (!isJsonObject(data)) return err("data must be a JSON object");
  const text = (k: string): string => { const x = v[k]; return isStr(x) ? x : ""; };
  const mt = (k: string): string => { const x = m[k]; return isStr(x) ? x : ""; };
  const sev = text("severity"), sevOk: Severity = sev === "ok" || sev === "warn" || sev === "bad" ? sev : "info";
  return ok({
    schema: "fleet-message", schemaVersion: FLEET_MESSAGE_SCHEMA_VERSION, messageId: text("messageId"), kind: text("kind"), label: text("label"), severity: sevOk,
    nature: { type: isStr(nat["type"]) ? nat["type"] : "", category: catOf(nat["category"]), purpose: isStr(nat["purpose"]) ? nat["purpose"] : "", action: nat["action"] === "act" ? "act" : nat["action"] === "review" ? "review" : "none", audience: nat["audience"] === "operator" ? "operator" : nat["audience"] === "security" ? "security" : "any", safeToIgnore: nat["safeToIgnore"] === true, safeToReprocess: nat["safeToReprocess"] === true },
    correlation: { subject: { kind: "device", name: isStr(subj["name"]) ? subj["name"] : "", machineId: isStr(subj["machineId"]) ? subj["machineId"] : "" }, conversationId: isStr(cor["conversationId"]) ? cor["conversationId"] : "", relatesTo: isStr(cor["relatesTo"]) ? cor["relatesTo"] : null, runId: isStr(cor["runId"]) ? cor["runId"] : null },
    queuedAt: text("queuedAt"), sentAt: text("sentAt"),
    source: { program: "device-ops", version: isStr(src["version"]) ? src["version"] : "" },
    machine: { machineId: mt("machineId"), name: mt("name"), addresses: strs(m["addresses"]) ? m["addresses"] : [], model: mt("model"), serial: mt("serial"), mac: mt("mac"), bios: mt("bios"), sshHostKeyFingerprint: mt("sshHostKeyFingerprint") },
    summary: sm === null ? null : { what: isObj(sm) && isStr(sm["what"]) ? sm["what"] : "", steps: isObj(sm) && strs(sm["steps"]) ? sm["steps"] : [] },
    body: text("body"), data,
  });
};

if (import.meta.main) { writeFileSync(new URL("../../schema/fleet-message.schema.json", import.meta.url), `${JSON.stringify(fleetMessageSchema, null, 2)}\n`); console.log(readFileSync(new URL("../../schema/fleet-message.schema.json", import.meta.url), "utf8").length, "bytes written"); }
