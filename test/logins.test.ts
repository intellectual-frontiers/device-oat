import { expect, test } from "bun:test";
import { digest, newPending, onFailure, onLogin, parseAuthLine, type LoginEvent } from "../src/security/logins.ts";

const ok = (user: string, from = "192.168.1.9", key: string | null = "ED25519 SHA256:abc/DEF+1="): LoginEvent & { readonly tag: "ok" } => ({ tag: "ok", user, from, method: "publickey", key, via: "ssh" });

test("parses ssh and console lines", () => {
  expect(parseAuthLine("Accepted publickey for s-device-ops from 192.168.1.5 port 51234 ssh2: ED25519 SHA256:AbC+/12=")).toEqual({ tag: "ok", user: "s-device-ops", from: "192.168.1.5", method: "publickey", key: "ED25519 SHA256:AbC+/12=", via: "ssh" });
  expect(parseAuthLine("Accepted password for snshah from fe80::1 port 22 ssh2")).toMatchObject({ tag: "ok", user: "snshah", key: null, method: "password" });
  expect(parseAuthLine("Failed password for invalid user admin from 10.0.0.7 port 4444 ssh2")).toEqual({ tag: "failed", user: "admin", from: "10.0.0.7", method: "password", knownUser: false });
  expect(parseAuthLine("Failed publickey for snshah from 10.0.0.7 port 4444 ssh2: RSA SHA256:x")).toMatchObject({ tag: "failed", knownUser: true });
  expect(parseAuthLine("Invalid user oracle from 1.2.3.4 port 55")).toMatchObject({ tag: "failed", user: "oracle" });
  expect(parseAuthLine("pam_unix(login:session): session opened for user root(uid=0) by LOGIN(uid=0)")).toEqual({ tag: "ok-console", user: "root" });
  expect(parseAuthLine("Server listening on 0.0.0.0 port 22.")).toBeNull();
});

test("a login mail has who, address, method, key and time, and names the role", () => {
  const m = onLogin(newPending(), ok("s-device-ops"), Date.parse("2026-12-22T04:00:00Z"), "box-01");
  expect(m?.label).toBe("LOGIN s-device-ops");
  for (const t of ["s-device-ops", "device-ops oat account", "192.168.1.9", "publickey", "SHA256:abc/DEF+1=", "2026-12-22T04:00:00.000Z", "box-01"]) expect(m?.body).toContain(t);
  expect(onLogin(newPending(), { tag: "ok-console", user: "root" }, 0, "b")?.body).toContain("console");
});

test("repeats within 30 minutes are counted, then reported; different key or address is a new mail", () => {
  const p = newPending(); const t0 = 1_000_000;
  expect(onLogin(p, ok("s-device-ops"), t0, "b")).not.toBeNull();
  expect(onLogin(p, ok("s-device-ops"), t0 + 60_000, "b")).toBeNull();
  expect(onLogin(p, ok("s-device-ops"), t0 + 120_000, "b")).toBeNull();
  expect(onLogin(p, ok("s-device-ops", "192.168.1.10"), t0 + 130_000, "b")).not.toBeNull();
  const again = onLogin(p, ok("s-device-ops"), t0 + 31 * 60_000, "b");
  expect(again?.body).toContain("2 more login(s)");
});

test("at most 20 login mails an hour", () => {
  const p = newPending(); let sent = 0;
  for (let i = 0; i < 50; i++) if (onLogin(p, ok("u", `10.0.0.${i}`), 5_000_000 + i, "b") !== null) sent++;
  expect(sent).toBe(20);
});

test("failed logins make one digest per 15 minutes, with counts and no passwords", () => {
  const p = newPending();
  for (let i = 0; i < 500; i++) onFailure(p, { tag: "failed", user: `u${i % 3}`, from: "6.6.6.6", method: "password", knownUser: false });
  onFailure(p, { tag: "failed", user: "root", from: "7.7.7.7", method: "password", knownUser: true });
  const d = digest(p, 10_000_000, "b");
  expect(d?.label).toBe("FAILED LOGINS"); expect(d?.body).toContain("501 failed"); expect(d?.body).toContain("6.6.6.6: 500");
  onFailure(p, { tag: "failed", user: "x", from: "8.8.8.8", method: "password", knownUser: false });
  expect(digest(p, 10_000_000 + 60_000, "b")).toBeNull();                 // too soon
  expect(digest(p, 10_000_000 + 16 * 60_000, "b")).not.toBeNull();
  expect(digest(newPending(), 1, "b")).toBeNull();                         // nothing failed, no mail
});

test("a line with a password-looking text never reaches a mail", () => {
  const e = parseAuthLine("Failed password for invalid user bob from 1.1.1.1 port 22 ssh2 hunter2-SECRET");
  const p = newPending(); if (e !== null && e.tag === "failed") onFailure(p, e);
  expect(digest(p, 99_999_999, "b")?.body).not.toContain("hunter2");
});

import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { journalArgs } from "../src/commands/loginwatch.ts";

test("journalctl arguments never combine options that exclude each other", () => {
  for (const exists of [true, false]) {
    const a = journalArgs("/var/device-ops", exists);
    const exclusive = a.filter((x) => /^--(since|cursor|cursor-file|after-cursor)(=|$)/.test(x));
    expect(exclusive.length).toBe(1);
    expect(exclusive[0]).toBe("--cursor-file=/var/device-ops/loginwatch.cursor");
  }
});

test("the real journalctl accepts the arguments (first start and restart with a cursor file)", () => {
  const d = mkdtempSync(join(tmpdir(), "oat-jc-"));
  for (const exists of [false, true]) {
    const args = journalArgs(d, exists).filter((x) => x !== "-f");   // same arguments, minus following, so the command ends
    const r = spawnSync("journalctl", ["--no-pager", ...args], { encoding: "utf8", timeout: 20_000 });
    if (r.error !== undefined) return;   // no journalctl on this machine (the Hyper-V acceptance run covers it)
    expect(`${r.stderr}`).not.toContain("Please specify only one");
    expect(`${r.stderr}`).not.toContain("unrecognized option");
  }
});
