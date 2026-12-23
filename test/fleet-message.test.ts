import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { attachmentOf, fleetMessageSchema, kindOf, parseFleetMessage, toFleetMessage, FLEET_MESSAGE_FILENAME } from "../src/mail/fleet-message.ts";
import { buildMessage } from "../src/mail/mail.ts";
import { renderMail, type Ctx } from "../src/mail/compose.ts";

const ctx: Ctx = { host: "box-01", model: "Acme X1", serial: "S1", mac: "aa:bb:cc:dd:ee:ff", fingerprint: "SHA256:abc", bios: "v1", at: "2026-12-23T00:00:00Z" };
const src = { messageId: "id-1", subject: "INTERROGATION 20261223T190226Z-4968 | box-01 | 10.0.0.5", body: "line one\nline two", queuedAt: "2026-12-23T00:00:00Z", ctx, addresses: ["10.0.0.5"], data: { runId: "20261223T190226Z-4968", count: 3 } };

test("kind is a stable slug without ids", () => {
  expect(kindOf("INTERROGATION 20261223T190226Z-4968")).toBe("interrogation");
  expect(kindOf("TRIAGE STARTED")).toBe("triage-started");
});

test("the message validates and round-trips through the attachment", () => {
  const m = toFleetMessage(src, "2026-12-23T00:01:00Z");
  expect(parseFleetMessage(JSON.parse(Buffer.from(attachmentOf(m).contentBase64, "base64").toString("utf8")))).toEqual({ tag: "ok", value: m });
  expect(m.kind).toBe("interrogation"); expect(m.machine.addresses).toEqual(["10.0.0.5"]); expect(m.data["count"]).toBe(3);
});

test("human body and JSON come from the same source: the JSON body text appears in the text mail", () => {
  const m = toFleetMessage(src, "t");
  expect(renderMail(src.subject, src.body, ctx, src.addresses).text).toContain(m.body);
});

test("a wrong message is refused with the field named", () => {
  const m = toFleetMessage(src, "t");
  expect(parseFleetMessage({ ...m, schemaVersion: 2 }).tag).toBe("err");
  expect(parseFleetMessage({ ...m, severity: "loud" }).tag).toBe("err");
  expect(parseFleetMessage({ ...m, machine: { ...m.machine, addresses: "x" } }).tag).toBe("err");
});

test("the mail carries html and the attachment together", () => {
  const m = toFleetMessage(src, "t");
  const raw = buildMessage({ from: "a@b.c", to: "d@e.f" }, "S", "text", [attachmentOf(m)], "id@x", "d", "<p>hi</p>");
  expect(raw).toContain("multipart/mixed"); expect(raw).toContain("multipart/alternative"); expect(raw).toContain("text/html");
  expect(raw).toContain(`filename="${FLEET_MESSAGE_FILENAME}"`);
});

test("no secret-like keys appear in the machine block or schema", () => {
  expect(Object.keys(JSON.parse(JSON.stringify(fleetMessageSchema["properties"])))).not.toContain("password");
  expect(JSON.stringify(fleetMessageSchema["properties"])).not.toMatch(/password|token|secret/i);
});

test("the shipped JSON Schema file is the generated one", () => {
  expect(readFileSync(new URL("../schema/fleet-message.schema.json", import.meta.url), "utf8")).toBe(`${JSON.stringify(fleetMessageSchema, null, 2)}\n`);
});

import { decodeSmart } from "../src/collect/smart.ts";
test("SMART without root says it needs root, not 'virtual disk'", () => {
  const r = decodeSmart({ smartctl: { messages: [{ string: "/dev/nvme0n1: Smartctl open device: /dev/nvme0n1 failed: Permission denied", severity: "error" }] } });
  expect(r.tag).toBe("unavailable"); expect(JSON.stringify(r)).toContain("needs root");
});

import { zoneTempC } from "../src/forensics/records.ts";
test("thermal zone noise is skipped, real readings kept", () => {
  expect(zoneTempC(-263200)).toBeNull(); expect(zoneTempC(Number.NaN)).toBeNull(); expect(zoneTempC(0)).toBeNull(); expect(zoneTempC(200000)).toBeNull();
  expect(zoneTempC(35000)).toBe(35);
});

test("a very long html line is sent as base64, never as a line over 998 bytes", () => {
  const raw = buildMessage({ from: "a@b.c", to: "d@e.f" }, "S", "short", [], "id@x", "d", `<p>${"x".repeat(3000)}</p>`);
  expect(raw.split("\r\n").every((l) => l.length <= 998)).toBe(true);
  expect(raw).toContain("Content-Transfer-Encoding: base64");
});

import { fleetMail } from "../src/mail/fleet-message.ts";
/** A tiny MIME reader for the test: splits one multipart level by its boundary and decodes the part body. */
const parts = (raw: string, boundary: string): readonly { readonly head: string; readonly body: string }[] =>
  raw.split(`--${boundary}`).slice(1).filter((p) => !p.startsWith("--")).map((p) => { const [head = "", ...rest] = p.replace(/^\r\n/, "").split("\r\n\r\n"); return { head, body: rest.join("\r\n\r\n") }; });
const decode = (p: { head: string; body: string }): string => /Content-Transfer-Encoding: base64/i.test(p.head) ? Buffer.from(p.body.replace(/\s+/g, ""), "base64").toString("utf8") : p.body;

test("every fleet mail is multipart: text, HTML and fleet-message.json, all lines under 998 bytes", () => {
  const long = { ...src, body: `${src.body}\n${"y".repeat(2500)}` };
  const m = fleetMail(long, "2026-12-23T00:01:00Z");
  const raw = buildMessage({ from: "a@b.c", to: "d@e.f" }, "S", m.text, m.attachments, "id@x", "d", m.html);
  expect(raw.split("\r\n").every((l) => l.length <= 998)).toBe(true);
  const top = /multipart\/mixed; boundary="([^"]+)"/.exec(raw)?.[1] ?? "";
  const [alt, json] = parts(raw, top);
  expect(alt?.head).toContain("multipart/alternative"); expect(json?.head).toContain(`filename="${FLEET_MESSAGE_FILENAME}"`);
  const altB = /boundary="([^"]+)"/.exec(alt?.head ?? "")?.[1] ?? "";
  const [text, html] = parts(alt?.body ?? "", altB);
  expect(text?.head).toContain("text/plain"); expect(html?.head).toContain("text/html");
  expect(decode(html ?? { head: "", body: "" })).toContain("<html"); expect(decode(text ?? { head: "", body: "" })).toContain("line one");
  const parsed = parseFleetMessage(JSON.parse(decode(json ?? { head: "", body: "" })));
  expect(parsed.tag).toBe("ok");
  if (parsed.tag === "ok") expect(parsed.value.body).toContain("line one");
});

import { isLoginName, upgradeRuleText } from "../src/update/sudoers.ts";
test("the upgrade rule names one user and one command, nothing wider", () => {
  const t = upgradeRuleText("s-prime");
  expect(t).toContain("s-prime ALL=(root) NOPASSWD: /usr/local/bin/device-ops root upgrade\n");
  expect(t.split("\n").filter((l) => !l.startsWith("#") && l !== "").length).toBe(1);
  expect(isLoginName("s-prime")).toBe(true); expect(isLoginName("a b")).toBe(false); expect(isLoginName("x\nALL")).toBe(false); expect(isLoginName("")).toBe(false);
});
