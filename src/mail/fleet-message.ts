/** The structured twin of every fleet mail. The human HTML/text body and this JSON are built from the same source object (a `Queued` message plus the machine's identity), so they cannot drift.
 *  A mail watcher reads the attachment `fleet-message.json` and never parses the human text. The JSON Schema is shipped as schema/fleet-message.schema.json (generated from `fleetMessageSchema`; `bun src/mail/fleet-message.ts` rewrites it).
 *  Never holds secrets: only identity, labels, the body text and caller-supplied facts. */
import { readFileSync, writeFileSync } from "node:fs";
import { err, ok, type Result } from "../core/result.ts";
import { toneOf, leadFor, renderMail, type Ctx, type Tone } from "./compose.ts";
import type { Attachment } from "./mail.ts";
import { VERSION } from "../version.ts";

export const FLEET_MESSAGE_SCHEMA_VERSION = 1;
export const FLEET_MESSAGE_FILENAME = "fleet-message.json";
export const FLEET_MESSAGE_CONTENT_TYPE = "application/vnd.fleet-message+json";

export type Json = string | number | boolean | null | readonly Json[] | { readonly [k: string]: Json };
export type Severity = Tone;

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
  readonly queuedAt: string;
  readonly sentAt: string;
  readonly source: { readonly program: "device-ops"; readonly version: string };
  readonly machine: { readonly name: string; readonly addresses: readonly string[]; readonly model: string; readonly serial: string; readonly mac: string; readonly bios: string; readonly sshHostKeyFingerprint: string };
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

export interface Source { readonly messageId: string; readonly subject: string; readonly body: string; readonly queuedAt: string; readonly ctx: Ctx; readonly addresses: readonly string[]; readonly data?: { readonly [k: string]: Json } }

/** Pure: the one object the human mail and the JSON attachment are both made from. */
export const toFleetMessage = (s: Source, sentAt: string): FleetMessage => {
  const label = s.subject.split(" | ")[0] ?? s.subject;
  const lead = leadFor(s.subject);
  return {
    schema: "fleet-message", schemaVersion: FLEET_MESSAGE_SCHEMA_VERSION, messageId: s.messageId, kind: kindOf(label), label, severity: toneOf(s.subject), queuedAt: s.queuedAt, sentAt,
    source: { program: "device-ops", version: VERSION },
    machine: { name: s.ctx.host, addresses: s.addresses, model: s.ctx.model, serial: s.ctx.serial, mac: s.ctx.mac, bios: s.ctx.bios, sshHostKeyFingerprint: s.ctx.fingerprint },
    summary: lead === null ? null : { what: lead.what, steps: lead.steps },
    body: s.body.trim(), data: s.data ?? {},
  };
};

export const attachmentOf = (m: FleetMessage): Attachment => ({ filename: FLEET_MESSAGE_FILENAME, contentType: FLEET_MESSAGE_CONTENT_TYPE, contentBase64: Buffer.from(`${JSON.stringify(m, null, 2)}\n`, "utf8").toString("base64") });

/** Everything a fleet mail is made of, from one source: the plain-text alternative, the HTML body and the `fleet-message.json` attachment. Every sender uses this, so no mail lacks a part. */
export const fleetMail = (s: Source, sentAt: string): { readonly text: string; readonly html: string; readonly attachments: readonly Attachment[] } => {
  const r = renderMail(s.subject, s.body, s.ctx, s.addresses);
  return { text: r.text, html: r.html, attachments: [attachmentOf(toFleetMessage(s, sentAt))] };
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
  required: ["schema", "schemaVersion", "messageId", "kind", "label", "severity", "queuedAt", "sentAt", "source", "machine", "summary", "body", "data"],
  properties: {
    schema: { const: "fleet-message" },
    schemaVersion: { const: FLEET_MESSAGE_SCHEMA_VERSION },
    messageId: { type: "string", minLength: 1 },
    kind: { type: "string", pattern: "^[a-z][a-z-]*$" },
    label: str,
    severity: { enum: ["ok", "warn", "bad", "info"] },
    queuedAt: { type: "string", format: "date-time" },
    sentAt: { type: "string", format: "date-time" },
    source: { type: "object", additionalProperties: false, required: ["program", "version"], properties: { program: { const: "device-ops" }, version: str } },
    machine: { type: "object", additionalProperties: false, required: ["name", "addresses", "model", "serial", "mac", "bios", "sshHostKeyFingerprint"], properties: { name: str, addresses: { type: "array", items: str }, model: str, serial: str, mac: str, bios: str, sshHostKeyFingerprint: str } },
    summary: { oneOf: [{ type: "null" }, { type: "object", additionalProperties: false, required: ["what", "steps"], properties: { what: str, steps: { type: "array", items: str } } }] },
    body: str,
    data: { type: "object", description: "Typed facts attached by the sender; values are JSON." },
  },
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isJson = (v: unknown): v is Json => v === null || ["string", "number", "boolean"].includes(typeof v) || (Array.isArray(v) && v.every(isJson)) || (isObj(v) && Object.values(v).every(isJson));
const isJsonObject = (v: unknown): v is { readonly [k: string]: Json } => isObj(v) && isJson(v);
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
  const m = v["machine"]; if (!isObj(m) || !["name", "model", "serial", "mac", "bios", "sshHostKeyFingerprint"].every((k) => isStr(m[k])) || !strs(m["addresses"])) return err("machine is wrong");
  const sm = v["summary"]; if (sm !== null && (!isObj(sm) || !isStr(sm["what"]) || !strs(sm["steps"]))) return err("summary is wrong");
  const data = v["data"]; if (!isJsonObject(data)) return err("data must be a JSON object");
  const text = (k: string): string => { const x = v[k]; return isStr(x) ? x : ""; };
  const mt = (k: string): string => { const x = m[k]; return isStr(x) ? x : ""; };
  const sev = text("severity"), sevOk: Severity = sev === "ok" || sev === "warn" || sev === "bad" ? sev : "info";
  return ok({
    schema: "fleet-message", schemaVersion: FLEET_MESSAGE_SCHEMA_VERSION, messageId: text("messageId"), kind: text("kind"), label: text("label"), severity: sevOk, queuedAt: text("queuedAt"), sentAt: text("sentAt"),
    source: { program: "device-ops", version: isStr(src["version"]) ? src["version"] : "" },
    machine: { name: mt("name"), addresses: strs(m["addresses"]) ? m["addresses"] : [], model: mt("model"), serial: mt("serial"), mac: mt("mac"), bios: mt("bios"), sshHostKeyFingerprint: mt("sshHostKeyFingerprint") },
    summary: sm === null ? null : { what: isObj(sm) && isStr(sm["what"]) ? sm["what"] : "", steps: isObj(sm) && strs(sm["steps"]) ? sm["steps"] : [] },
    body: text("body"), data,
  });
};

if (import.meta.main) { writeFileSync(new URL("../../schema/fleet-message.schema.json", import.meta.url), `${JSON.stringify(fleetMessageSchema, null, 2)}\n`); console.log(readFileSync(new URL("../../schema/fleet-message.schema.json", import.meta.url), "utf8").length, "bytes written"); }
