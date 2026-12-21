import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseMailConf } from "../src/mail/mail.ts";
import { enqueue, pending, deliver } from "../src/mail/outbox.ts";
import { subjectFor, connectText } from "../src/commands/firstboot.ts";

test("placeholder mail.conf values are refused, real ones accepted", () => {
  expect(parseMailConf("MAIL_TO=you@your-domain.invalid\nMAIL_FROM=a@b.invalid\nCF_API_TOKEN=x\nCF_ACCOUNT_ID=y").tag).toBe("err");
  expect(parseMailConf("# example.com in a comment is fine\nMAIL_TO=ops@corp.org\nMAIL_FROM=oat@corp.org\nCF_API_TOKEN=abc\nCF_ACCOUNT_ID=def").tag).toBe("ok");
});
test("a plain-http API base is refused (token would travel in clear)", () => {
  const c = parseMailConf("MAIL_TO=ops@corp.org\nMAIL_FROM=oat@corp.org\nCF_API_TOKEN=abc\nCF_ACCOUNT_ID=def\nCF_API_BASE=http://evil.example");
  expect(c.tag === "ok" && c.value.tag === "cloudflare" && c.value.apiBase).toBe("https://api.cloudflare.com");
});
test("outbox keeps the message when there is no mail config", async () => {
  const v = mkdtempSync(join(tmpdir(), "oat-"));
  expect(await deliver(v, null, "s", "b", () => undefined, 0)).toBe("no-mail-config");
  expect(pending(v).length).toBe(1);
  expect(enqueue(v, "s2", "b2")).toBe(true);
  expect(pending(v).length).toBe(2);
});
test("an unreachable mail service gives up after the patience, message stays queued", async () => {
  const v = mkdtempSync(join(tmpdir(), "oat-"));
  const c = parseMailConf("MAIL_TO=ops@corp.org\nMAIL_FROM=oat@corp.org\nCF_API_TOKEN=abc\nCF_ACCOUNT_ID=def\nCF_API_BASE=http://127.0.0.1:9");
  if (c.tag !== "ok") throw new Error("conf");
  expect(await deliver(v, c.value, "s", "b", () => undefined, 0)).toBe("gave-up");
  expect(pending(v).length).toBe(1);
});
test("subjects lead with the verdict and identify the machine", () => {
  expect(subjectFor("RETIRE", "intelnuc8i7beh-8559u-01", ["192.168.1.5"])).toBe("RETIRE | intelnuc8i7beh-8559u-01 | 192.168.1.5");
  expect(subjectFor("OK", "", [])).toBe("OK | unnamed | {ip}");
});
test("first-boot text says when to expect the final email and what to do if SSH fails", () => {
  const t = connectText("h", ["10.0.0.2"], "snshah", "2026-12-20 04:00 UTC");
  expect(t).toContain("EXPECT the FINAL email");
  expect(t).toContain("If SSH does not answer");
});
import { logsArgs } from "../src/commands/logs.ts";
test("the journalctl query is accepted by the real journalctl", () => {
  if (Bun.which("journalctl") === null) return;
  const r = Bun.spawnSync(["journalctl", ...logsArgs(false), "-n", "1"]);
  expect(r.stderr.toString()).not.toContain("can only be used");
  expect(r.stderr.toString()).not.toContain("Failed to");
});
import { partsFromRows, vanished } from "../src/osq/components.ts";
import { evaluate } from "../src/evaluate/verdict.ts";
import { evidence } from "./fixtures.ts";
test("a part that disappears during the run is a failure even if all tests passed", () => {
  const before = partsFromRows({ memory: [], pci: [{ pci_slot: "0000:00:1f.6", vendor: "Intel", model: "NIC", pci_class: "Ethernet" }], usb: [], nics: [], disks: [{ serial: "S1", name: "sda", model: "m", size: "1" }] });
  const after = before.filter((p) => p.kind !== "disk");
  const gone = vanished(before, after);
  expect(gone.map((g) => g.kind)).toEqual(["disk"]);
  const r = evaluate({ ...evidence(), vanished: gone });
  expect(r.verdict.tag).toBe("retire");
  expect(r.machineFindings.some((f) => f.code === "component-vanished")).toBe(true);
});
import { isFixed, type Part } from "../src/osq/components.ts";
test("pulling the stick, a keyboard or a USB NIC is not a failure", () => {
  const before: Part[] = [{ kind: "usb", id: "1:2:s", detail: "stick" }, { kind: "nic", id: "aa", detail: "enx001122" }, { kind: "disk", id: "SER1", detail: "nvme0n1" }, { kind: "memory", id: "A:1", detail: "8192 MB" }];
  expect(vanished(before, [{ kind: "disk", id: "SER1", detail: "x" }, { kind: "memory", id: "A:1", detail: "y" }]).length).toBe(0);
  expect(isFixed({ kind: "nic", id: "bb", detail: "eno1" })).toBe(true);
});
test("a disk is identified by serial, so renaming sda to sdb is not a change", () => {
  const a = partsFromRows({ memory: [], pci: [], usb: [], nics: [], disks: [{ serial: "SER1", name: "sda", model: "m", size: "1" }] });
  const b = partsFromRows({ memory: [], pci: [], usb: [], nics: [], disks: [{ serial: "SER1", name: "sdb", model: "m", size: "1" }] });
  expect(vanished(a, b).length).toBe(0);
});
import { SQL } from "../src/osq/components.ts";
test("every SQL string sent to osquery runs on the real osqueryi (skipped where osquery is not installed)", () => {
  const bin = Bun.which("osqueryi");
  if (bin === null) return;
  for (const [name, q] of Object.entries(SQL)) {
    const r = Bun.spawnSync([bin, "--json", q]);
    expect(`${name}: ${r.stderr.toString()}`).not.toMatch(/^Error:|no such (column|table)|syntax error/im);
    expect(r.exitCode).toBe(0);
  }
});

import { readyText, WATCH_COMMANDS } from "../src/commands/firstboot.ts";
describe("ready email", () => {
  const base = { host: "oat-abc", serial: "SN1", mac: "aa:bb:cc:dd:ee:ff", ips: ["192.168.1.50"], user: "snshah", fingerprint: "SHA256:abc" };
  test("tells the owner what to do and carries the AI block", () => {
    const t = readyText({ ...base, watchKey: true });
    expect(t).toContain("Pull the USB stick"); expect(t).toContain("Press the power button"); expect(t).toContain("ssh s-device-oat@192.168.1.50");
    expect(t).toContain("oat-abc"); expect(t).toContain("aa:bb:cc:dd:ee:ff"); for (const c of WATCH_COMMANDS) expect(t).toContain(c);
  });
  test("never contains a password or key, and says so when there is no watch key", () => {
    const t = readyText({ ...base, watchKey: false });
    expect(t).toContain("no AI-watch key"); expect(t).not.toContain("ssh s-device-oat@"); expect(t).not.toMatch(/token|BEGIN|ssh-ed25519/i);
  });
});

import { assessRemote, type RemoteFacts } from "../src/collect/remote.ts";
describe("remote manageability gate", () => {
  const good: RemoteFacts = { sshListening: true, hasAddress: true, hasRoute: true, dnsWorks: true, firewallAllowsSsh: true, mailDelivered: true, clockSynced: true, collectorUp: true, metricsUp: true, watchAccount: true, remoteLoginSeen: true, hardwareWatchdog: true };
  test("a fully reachable machine has no findings", () => expect(assessRemote(good)).toEqual([]));
  test("no ssh, no mail or no address fails", () => {
    for (const bad of [{ sshListening: false }, { mailDelivered: false }, { hasAddress: false }, { dnsWorks: false }]) expect(assessRemote({ ...good, ...bad }).some((f) => f.severity === "fail" && f.code === "not-remotely-manageable")).toBe(true);
  });
  test("nobody ever logged in is flagged as not proven, not as a hardware failure", () => {
    const f = assessRemote({ ...good, remoteLoginSeen: false }); expect(f.length).toBe(1); expect(f[0]?.severity).toBe("warn"); expect(f[0]?.message).toContain("REMOTE ACCESS NOT PROVEN");
  });
});

import { buildMessage, smtpTlsArgs } from "../src/mail/mail.ts";
describe("smtp relay", () => {
  test("plain relay without credentials needs no TLS, credentials force it", () => {
    expect(smtpTlsArgs("smtp://smtp.fcr.erga.fyi:25", "")).toEqual([]);
    expect(smtpTlsArgs("smtp://mail.example.org:587", "bob")).toEqual(["--ssl-reqd"]);
    expect(smtpTlsArgs("smtps://mail.example.org:465", "bob")).toEqual([]);
  });
  test("attachments become a MIME multipart message", () => {
    const m = buildMessage({ from: "a@b.c", to: "d@e.f" }, "S", "hello\nworld", [{ filename: "r.txt", contentType: "text/plain", contentBase64: "aGk=" }], "id1@x", "Sun, 20 Dec 2026 00:00:00 +0000");
    expect(m).toContain("multipart/mixed"); expect(m).toContain('filename="r.txt"'); expect(m).toContain("aGk="); expect(m).toContain("hello\r\nworld");
    expect(buildMessage({ from: "a@b.c", to: "d@e.f" }, "S", "x", [], "id", "d")).toContain("text/plain");
  });
});

import { bodyToHtml, leadFor, renderMail, toneOf } from "../src/mail/compose.ts";
describe("email composition", () => {
  const ctx = { host: "oat-abc", model: "Intel NUC", serial: "SN1", mac: "aa:bb", fingerprint: "SHA256:xyz", bios: "BECFL357.86A.0089 (06/2021)", at: "2026-12-20T00:00:00Z" };
  test("every mail carries the machine, address and ssh commands in html and text", () => {
    const r = renderMail("READY TO TRIAGE | Intel NUC | SN1 | 1.2.3.4", "details here", ctx, ["192.168.1.40"]);
    for (const t of [r.text, r.html]) { expect(t).toContain("oat-abc"); expect(t).toContain("192.168.1.40"); expect(t).toContain("ssh snshah@192.168.1.40"); expect(t).toContain("ssh s-device-oat@192.168.1.40"); expect(t).toContain("SHA256:xyz"); }
    expect(r.html).toContain("<table"); expect(r.html).toContain("IN PLAIN WORDS"); expect(r.text).toContain("IN PLAIN WORDS");
  });
  test("html is escaped and table-based", () => { const h = bodyToHtml("<script>alert(1)</script>\n\nHEADING LINE\n  code one\n  code two"); expect(h).not.toContain("<script>"); expect(h).toContain("&lt;script&gt;"); });
  test("tone and plain-words lead follow the subject", () => {
    expect(toneOf("RETIRE | x")).toBe("bad"); expect(toneOf("REUSE WITH CAUTION | x")).toBe("warn"); expect(toneOf("REUSE | x")).toBe("ok"); expect(toneOf("READY TO TRIAGE | x")).toBe("info");
    expect(leadFor("RETIRE | x")?.what).toContain("did NOT pass"); expect(leadFor("CRASHED | x")?.steps.length).toBeGreaterThan(0); expect(leadFor("something else")).toBeNull();
  });
  test("no address yet is said in words, not left blank", () => { expect(renderMail("PROGRESS | x", "b", ctx, []).text).toContain("no address yet"); });
});

describe("email tone and headings", () => {
  test("a faulty drive is amber, brand names with OK inside are not green", () => { expect(toneOf("REUSE NEW DISK | x")).toBe("warn"); expect(toneOf("READY TO TRIAGE | HP ProBook | SN")).toBe("info"); });
  test("a numbered caps lead-in becomes a heading", () => { const h = bodyToHtml("3. LET AN AI WATCH IT. Paste this into Claude."); expect(h).toContain("3. LET AN AI WATCH IT"); expect(h).toContain("Paste this into Claude."); expect(h.indexOf("LET AN AI")).toBeLessThan(h.indexOf("Paste this")); });
});

import { normaliseBody } from "../src/mail/compose.ts";
import { parseArgs } from "../src/cli.ts";
describe("no literal backslash-n in mail", () => {
  const ctx = { host: "h", model: "m", serial: "s", mac: "a", fingerprint: "f", bios: "BECFL357.86A.0089 (06/2021)", at: "t" };
  test("a body typed on a command line gets real line breaks", () => {
    expect(normaliseBody("WHAT THIS IS\\nOne test mail")).toBe("WHAT THIS IS\nOne test mail");
    const c = parseArgs(["notify", "S", "a\\nb"]); expect(c.tag === "notify" && c.body).toBe("a\nb");
  });
  test("rendered text and html never show a literal backslash-n", () => {
    const r = renderMail("PROGRESS | x", normaliseBody("one\\ntwo\\n\\nTHREE HEADING\\n  code"), ctx, ["1.2.3.4"]);
    expect(r.text).not.toContain("\\n"); expect(r.html).not.toContain("\\n");
  });
  test("bodies composed in the code use real newlines", () => {
    for (const f of ["src/commands/firstboot.ts", "src/commands/test.ts"]) expect(readFileSync(f, "utf8")).not.toMatch(/note\("[A-Z ]+", `[^`]*\\\\n/);
  });
});

import { overlayYaml, validEndpoint, DEFAULT_FORWARD } from "../src/otel/forward.ts";
test("otel overlay forwards all three signals and names the service", () => {
  const y = overlayYaml(DEFAULT_FORWARD);
  expect(y).toContain("service.name");
  expect(y).toContain("device-oat");
  expect((y.match(/otlphttp\/forward\]/g) ?? []).length).toBe(3);
  expect(y).toContain("http://monitor.fcr.erga.fyi:4318");
});
test("otel overlay without an endpoint has no forward exporter; bad endpoints are refused", () => {
  expect(overlayYaml(null)).not.toContain("otlphttp");
  expect(validEndpoint("ftp://x")).toBeNull();
  expect(validEndpoint("http://a b")).toBeNull();
  expect(validEndpoint("https://m.example.org:4318/")).toBe("https://m.example.org:4318");
});

import { methodChain, sampleOffsets, isAllZero, wipeTargets } from "../src/commands/wipe-disks.ts";
test("wipe: method order per drive type, overwrite always last", () => {
  expect(methodChain("nvme", { nvmeSanitize: true, ataSecureErase: false })).toEqual(["nvme-sanitize", "nvme-format", "blkdiscard-secure", "blkdiscard", "overwrite"]);
  expect(methodChain("nvme", { nvmeSanitize: false, ataSecureErase: false })[0]).toBe("nvme-format");
  expect(methodChain("hdd", { nvmeSanitize: false, ataSecureErase: false })).toEqual(["overwrite"]);
  expect(methodChain("ssd", { nvmeSanitize: false, ataSecureErase: true })[0]).toBe("ata-secure-erase");
});
test("wipe: sample offsets cover first and last MiB, are unique and inside the disk", () => {
  const size = 1_000_000_000_000; const o = sampleOffsets(size);
  expect(o[0]).toBe(0); expect(o.at(-1)).toBe(size - 1024 * 1024); expect(new Set(o).size).toBe(o.length);
  expect(o.every((x) => x >= 0 && x + 1024 * 1024 <= size)).toBe(true);
  expect(sampleOffsets(3 * 1024 * 1024).length).toBeGreaterThan(0);
});
test("wipe: zero check and target selection", () => {
  expect(isAllZero(new Uint8Array(100))).toBe(true);
  const b = new Uint8Array(100); b[99] = 1; expect(isAllZero(b)).toBe(false);
  expect(wipeTargets([])).toEqual([]);
});

test("ready mail says the install copied an image and did not securely wipe", () => {
  const t = readyText({ host: "h", serial: "s", mac: "m", ips: ["10.0.0.5"], fingerprint: "SHA256:x", watchKey: true, user: "snshah" });
  expect(t).toContain("COPIED from the stick");
  expect(t).toContain("NOT securely wiped");
});

import { parseFwupd, behind, flashGate, biosAgeYears, emailBody, vendorLink } from "../src/commands/firmware.ts";
const DEVS = JSON.stringify({ Devices: [
  { Name: "System Firmware", DeviceId: "aa", Vendor: "Intel", Version: "0.0.80", Flags: ["updatable", "internal"] },
  { Name: "WDS100T2X0C", DeviceId: "bb", Vendor: "WD", Version: "111110WD", Flags: ["updatable"] },
  { Name: "No version", DeviceId: "cc", Version: "" },
] });
const UPS = JSON.stringify({ Devices: [{ DeviceId: "aa", Releases: [{ Version: "0.0.84", Summary: "Security fixes" }] }] });
test("firmware: parse fwupd output, find what is behind", () => {
  const d = parseFwupd(DEVS, UPS);
  expect(d.length).toBe(2);
  expect(behind(d).map((x) => x.id)).toEqual(["aa"]);
  expect(parseFwupd("garbage", "")).toEqual([]);
});
test("firmware: every safety gate blocks a flash", () => {
  const dev = parseFwupd(DEVS, UPS)[0]!;
  const ok = { mode: "install" as const, typedFlash: false, acOnline: true, batteryPct: null, espMounted: true, testActive: false, device: dev };
  expect(flashGate(ok).tag).toBe("pass");
  expect(flashGate({ ...ok, mode: "report" }).tag).toBe("blocked");
  expect(flashGate({ ...ok, mode: "report", typedFlash: true }).tag).toBe("pass");
  expect(flashGate({ ...ok, acOnline: false }).tag).toBe("blocked");
  expect(flashGate({ ...ok, espMounted: false }).tag).toBe("blocked");
  expect(flashGate({ ...ok, testActive: true }).tag).toBe("blocked");
  expect(flashGate({ ...ok, device: { ...dev, updatable: false } }).tag).toBe("blocked");
  expect(flashGate({ ...ok, device: { ...dev, newest: null } }).tag).toBe("blocked");
});
test("firmware: bios age, vendor link and the email say what to do", () => {
  expect(biosAgeYears("2019-05-01", new Date("2021-05-01"))).toBeCloseTo(2, 0);
  expect(biosAgeYears("05/01/2019", new Date("2021-05-01"))).toBeCloseTo(2, 0);
  expect(biosAgeYears("unknown")).toBeNull();
  expect(vendorLink("Intel Corporation", "NUC8i7BEB")).toContain("intel.com");
  expect(vendorLink("Obscure Inc", "X1")).toContain("duckduckgo");
  const b = emailBody("h", { vendor: "Intel", board: "NUC", version: "1", date: "2019-05-01" }, behind(parseFwupd(DEVS, UPS)), [], null);
  expect(b).toContain("HOW TO UPDATE"); expect(b).toContain("sudo fwupdmgr update"); expect(b).toContain("0.0.84");
});

import { renderMail as renderMail2 } from "../src/mail/compose.ts";
test("mail: DETAILS heading is a table row with the same 24px left padding as the other headings", () => {
  const r = renderMail2("PROGRESS", "Still running after 30 min.", { host: "h", at: "now", model: "m", serial: "s", mac: "x", fingerprint: "", bios: "" } as never, ["10.0.0.1"]) as { html: string };
  const m = /<tr><td[^>]*padding:(\d+)px 24px (\d+)px 24px;[^>]*>DETAILS /.exec(r.html);
  expect(m).not.toBeNull();
  expect(r.html).toContain("HOW TO REACH IT");
  // every heading row (DETAILS, THIS MACHINE card, HOW TO REACH IT) uses a 24px left gutter
  const lefts = [...r.html.matchAll(/<td[^>]*padding:\d+px (\d+)px \d+px (\d+)px;[^>]*>(DETAILS|HOW TO REACH IT)/g)];
  expect(lefts.length).toBe(2); expect(lefts.every((x) => x[2] === "24")).toBe(true);
});

import { senderIdentity, bareAddress, buildMessage as bm2 } from "../src/mail/mail.ts";
test("mail identity: new sender name and prefix, old sticks are mapped, envelope address is bare", () => {
  expect(senderIdentity("device-oat@erga.fyi", "[device-oat]")).toEqual({ from: "Device OAT Service <s-device-oat@erga.fyi>", prefix: "[Device OAT]" });
  expect(senderIdentity("Device OAT Service <s-device-oat@erga.fyi>", "[Device OAT]")).toEqual({ from: "Device OAT Service <s-device-oat@erga.fyi>", prefix: "[Device OAT]" });
  expect(senderIdentity("ops@corp.org", "[mine]")).toEqual({ from: "Device OAT Service <ops@corp.org>", prefix: "[mine]" });
  expect(bareAddress("Device OAT Service <s-device-oat@erga.fyi>")).toBe("s-device-oat@erga.fyi");
  const c = parseMailConf("MAIL_TO=ops@corp.org\nMAIL_FROM=device-oat@erga.fyi\nSMTP_URL=smtp://relay.corp.org:25\nMAIL_SUBJECT_PREFIX=[device-oat]");
  expect(c.tag === "ok" && c.value.tag === "smtp" && c.value.from === "Device OAT Service <s-device-oat@erga.fyi>" && c.value.prefix === "[Device OAT]").toBe(true);
  expect(bm2({ from: "Device OAT Service <s-device-oat@erga.fyi>", to: "a@b.org" }, "S", "t", [], "id", "d")).toContain("From: Device OAT Service <s-device-oat@erga.fyi>");
});

import { plan as otelPlan, FILES as OTEL_FILES } from "../src/commands/otel.ts";
import { pathsFor as pf2 } from "../src/core/paths.ts";
test("otel browser: follows the three collector files, listens on spare ports, tells how in the mails", () => {
  const p = otelPlan(pf2("/"), "/tmp/v.jsonl");
  expect(p.follow.filter((a) => a.endsWith(".jsonl")).length).toBe(OTEL_FILES.length);
  expect(p.tui).toContain("14318"); expect(p.tui).not.toContain("4318"); expect(p.tui).toContain("--from-json-file");
  const r = renderMail2("PROGRESS", "x", { host: "h", at: "n", model: "m", serial: "s", mac: "x", fingerprint: "", bios: "" } as never, ["10.0.0.1"]) as { html: string; text: string };
  expect(r.html).toContain("device-oat otel"); expect(r.text).toContain("device-oat otel");
});

test("otel browser: does not start its own self-metrics server (port 8888 clashes with the running collector)", () => {
  expect(otelPlan(pf2("/"), "/tmp/v.jsonl").tui).toContain("--disable-internal-metrics");
});

import { isReuseVerdict } from "../src/commands/firstboot.ts";
test("released machines: only REUSE verdicts leave the device-oat screen", () => {
  expect(isReuseVerdict("REUSE")).toBe(true);
  expect(isReuseVerdict("REUSE WITH CAUTION | 4X4 BOX")).toBe(true);
  expect(isReuseVerdict("REUSE NEW DISK")).toBe(true);
  expect(isReuseVerdict("RETIRE")).toBe(false);
  expect(isReuseVerdict("RETIRE (unstable: crashed 3 times)")).toBe(false);
  const unit = require("node:fs").readFileSync("image/live/includes.chroot/etc/systemd/system/device-oat-top.service", "utf8") as string;
  expect(unit).toContain("ConditionPathExists=!/var/device-oat/released");
});

import { describeUpdate, needsRetry } from "../src/commands/updates.ts";
test("update sentences are never silent", () => {
  expect(describeUpdate({ kind: "upgraded", n: 12 })).toBe("12 packages upgraded");
  expect(describeUpdate({ kind: "current" })).toContain("already current");
  expect(describeUpdate({ kind: "failed", why: "E: x" })).toBe("FAILED: E: x");
  expect(describeUpdate({ kind: "skipped", why: "no network" })).toBe("SKIPPED: no network");
  expect(needsRetry("FAILED: x")).toBe(true);
  expect(needsRetry("SKIPPED: y")).toBe(true);
  expect(needsRetry("3 packages upgraded")).toBe(false);
});
