/** `device-oat firstboot`: run by a systemd service on every boot of an installed machine. Needs no login.
 *  1. say what happened to a run that died. 2. first time only: email the system information and how to connect.
 *  3. run the tests (with a heartbeat email). 4. persist the verdict, email it, remove the mail key, power off.
 *  A machine whose acceptance is finished never re-tests itself at boot. */
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { networkInterfaces, hostname } from "node:os";
import { applyUpdates, needsRetry, readUpdateResult } from "./updates.ts";
import { readFirmwareFacts, renderFacts } from "../collect/firmware-facts.ts";
import { applyNormalBoot, issueText } from "./normalboot.ts";
import { lookup } from "node:dns/promises";
import { liveAddresses } from "../mail/compose.ts";
import { join } from "node:path";
import { type Paths } from "../core/paths.ts";
import { loadConfig } from "../core/config.ts";
import { run } from "../core/exec.ts";
import { collectInventory } from "../collect/inventory.ts";
import { parseMailConf, type MailConfig } from "../mail/mail.ts";
import { deliver, dropEphemeral, flush, pending, type Delivery } from "../mail/outbox.ts";
import { loadState, recover, saveState, writeAtomic } from "../run/state.ts";
import { openLedger } from "../ledger/ledger.ts";
import { replaySpool } from "../otel/emit.ts";
import { endTick, sayAsk, sayBad, sayOk, tick } from "../ui/screen.ts";
import { runTests } from "./test.ts";
import { boostRestore } from "../thermal/boost.ts";

const MAX_ATTEMPTS = 3;

export const addresses = (): readonly string[] =>
  Object.values(networkInterfaces()).flatMap((l) => l ?? []).filter((a) => !a.internal && a.family === "IPv4").map((a) => a.address);

/** The text that tells the owner how to connect and watch. Pure, so it is unit-tested. */
export const connectText = (host: string, addrs: readonly string[], user = "snshah", expectBy = ""): string => [
  `This machine (${host}) has installed Debian 13 and device-oat and is is starting its tests now.`,
  ...(expectBy !== "" ? ["", `EXPECT the FINAL email by about ${expectBy}. If nothing arrives by then, treat the machine as frozen: power-cycle it, wait for the next email (it will say CRASHED and where), or read the screen.`] : []), "",
  "HOW TO WATCH IT",
  ...(addrs.length > 0 ? addrs.flatMap((a) => [`  watching (assistants, read-only, key login):  ssh s-device-oat@${a} device-oat status`, `  a person:  ssh ${user}@${a}`]) : ["  (no network address yet: check the cable and that the router hands out addresses)"]),
  `  A person logs in as ${user}; the first-login default password is in the device-oat README and is not repeated in mail. You will be asked to change it; the tests keep running meanwhile.`,
  "  If SSH does not answer: check the cable, look up this machine's lease on the router (hostname above), and that you are on a private network (192.168/16, 10/8, 172.16/12).",
  "  Then run:",
  "    device-oat status        where the run is, temperatures, queue of unsent emails",
  "    device-oat logs -f       live messages",
  "    device-oat report        the verdict so far",
  `  Metrics (Prometheus format): http://${addrs[0] ?? "<address>"}:9464/metrics   (private networks only)`,
].join("\n");

export interface ReadyFacts { readonly host: string; readonly serial: string; readonly mac: string; readonly ips: readonly string[]; readonly watchKey: boolean; readonly user: string; readonly fingerprint: string }

/** The only commands the watching AI account may run (enforced on the machine by /opt/device-oat/bin/oat-watch). */
export const WATCH_COMMANDS: readonly string[] = ["device-oat status", "device-oat status --json", "device-oat bundle", "device-oat logs", "device-oat report", "device-oat rules", "uptime"];

/** Email sent after the installed system booted once and powered itself off: what happened, what to do, a paste-able block for an AI, the human commands, what later emails mean. Pure, so it is unit-tested. */
/** A machine that passed (any REUSE verdict) is released: from the next start it boots like a normal Debian machine (login prompt, ssh, the weekly check), without the device-oat screen.
 *  RETIRE or unstable machines keep the device-oat screen: it says what to do with them. */
/** The login banner of a released machine: who tested it, the verdict, and the two commands that matter. */
export const writeBanner = (varDir: string, address: string | null = liveAddresses()[0] ?? null): void => {
  let verdict = "see the report"; try { verdict = readFileSync(join(varDir, "acceptance.done"), "utf8").trim() || verdict; } catch { /* none */ }
  try { writeAtomic("/etc/issue.d/20-device-oat.issue", issueText(verdict, hostname(), address)); } catch { /* read-only root: no banner */ }
};
export const isReuseVerdict = (verdict: string): boolean => /^\s*REUSE/i.test(verdict);
// @satisfies 012-R1
export const releaseMachine = (varDir: string): void => { try { writeAtomic(join(varDir, "released"), new Date().toISOString()); writeBanner(varDir); Bun.spawnSync(["systemctl", "stop", "device-oat-top.service"]); Bun.spawnSync(["systemctl", "start", "getty@tty1.service"]); void applyNormalBoot(); } catch { /* best effort: the marker alone keeps the screen off at the next start */ } };

export const readyText = (f: ReadyFacts): string => {
  const ip = f.ips[0] ?? "(none seen)";
  const find = `If the address changed: the machine's name on the network is ${f.host}${f.mac !== "" ? ` and its MAC address is ${f.mac}` : ""}; try ${f.host}.local, look for it in the router's client list, or wait for the TRIAGE STARTED email, which states the current address.`;
  const watch = f.watchKey
    ? `ssh s-device-oat@${ip}`
    : "(this machine has no AI-watch key, so the AI cannot log in: put a public key in device-oat/watch.pub on the stick and redo the install; the human steps below still work)";
  return [
    `1. WHAT HAPPENED`,
    `${f.host} (serial ${f.serial || "unknown"}) has Debian 13 and device-oat installed on its internal disk, started once from that disk, found its network and has switched itself off. Nothing has been tested yet.`,
    "",
    "HOW IT WAS INSTALLED: a ready-made Debian 13 image was COPIED from the stick (this is not a from-scratch Debian installer run). The disk was only quick-formatted: old data elsewhere on it was NOT securely wiped and may still be recoverable. A full wipe is a separate step (stick menu entry WIPE).",
    "",
    "2. DO THIS NOW",
    "  a. Pull the USB stick out of the machine.",
    "  b. Keep the network cable plugged in.",
    "  c. Press the power button. You do not need a keyboard, a screen or a login.",
    "  The tests then start by themselves, take roughly 1 to 3 hours, and the machine powers off when it is done. Power off means finished.",
    "",
    "3. LET AN AI WATCH IT. Paste everything between the lines into Claude on a computer on the same network:",
    "  ----------------------------------------------------------------",
    `  Watch a machine that is running a hardware acceptance test (device-oat). Do not change anything on it.`,
    `  Machine: ${f.host}, serial ${f.serial || "unknown"}, MAC ${f.mac || "unknown"}, last known address ${ip}.`,
    `  ${find}`,
    `  The SSH host key fingerprint of this machine is ${f.fingerprint || "(unavailable)"}. When you first connect, check it matches before you continue; stop if it differs. Never turn host-key checking off.`,
    `  Connect: ${watch}   (key login only; the account can only run these read-only commands: ${WATCH_COMMANDS.join(", ")}).`,
    `  The machine is powered on by me, then needs about 3 minutes to boot. Every 5 minutes run: device-oat status   and   device-oat logs   (one command per ssh call; shorten the output on your side, not with a pipe on the machine).`,
    `  ${f.watchKey ? "Before the machine powers off at the end, pull everything with: ssh s-device-oat@<address> device-oat bundle > oat-bundle.tgz   (reports, logs, metrics, ledger, journal). To poll progress use: device-oat status --json." : ""}`,
    `  Tell me in plain words: which test step it is on, temperatures, anything failed or warned. Alert me at once if: temperatures stay above 90 C, a test fails, status says CRASHED, or ssh stops answering for 15 minutes (it may have frozen or lost power).`,
    `  It is finished when the machine powers off (ssh stops answering) or status shows a verdict. Then, if it answers, run device-oat report and device-oat rules, and tell me the verdict: ACCEPT, WARN or RETIRE, with the reasons.`,
    "  ----------------------------------------------------------------",
    "",
    "4. THE SAME BY HAND",
    `  ssh snshah@${ip}     a person logs in with the first-login default from the device-oat README and must choose a new password. The tests keep running meanwhile.`,
    "  device-oat bundle > x.tgz  everything (reports, logs, metrics, ledger, journal) in one file",
    "  device-oat status        where the run is, temperatures, unsent emails",
    "  device-oat logs -f       live messages",
    "  device-oat report        the verdict so far",
    "  device-oat rules         the verdict rules as SQL: rows appear only for what is wrong",
    "  SSH only answers on private networks (192.168/16, 10/8, 172.16/12, Tailscale 100.64/10).",
    "",
    "5. THE EMAILS YOU WILL GET",
    "  TRIAGE STARTED   after you power it on: the tests began; states the current address and when to expect the verdict.",
    "  PROGRESS         every 30 minutes while testing. If these stop, the machine froze or lost power.",
    "  CRASHED          it stopped unexpectedly during a step and was powered on again; says where and what the log showed.",
    "  VERDICT          the end: ACCEPT, WARN or RETIRE with the reasons, then the machine powers off.",
    "  RETIRE (unstable) the machine crashed 3 times during the tests.",
  ].join("\n");
};

export { subjectFor } from "../mail/subject.ts";
import { subjectFor } from "../mail/subject.ts";
/** Subjects are composed while offline; the address is filled in when the mail is actually sent. */
export const fillIp = (subject: string): string => subject.replace("{ip}", addresses()[0] ?? "no network");

const clockOk = async (): Promise<boolean> => { const r = await run("timedatectl", ["show", "-p", "NTPSynchronized", "--value"], { timeoutMs: 5000 }); return r.tag === "ok" && r.value.stdout.trim() === "yes"; };
/** The relay's host name from mail.conf (SMTP_URL=smtp://host:port), or "" when mail goes another way. */
export const mailHost = (conf: string | null): string => /^SMTP_URL=\w+:\/\/([^:/\s]+)/m.exec(conf ?? "")?.[1] ?? "";
/** Waits for an address, a sane clock and, when mail goes through a named relay, for that name to resolve (a second wired port or a slow DHCP lease must not cost the first mail). */
const waitForNetwork = async (secs: number, relayHost = ""): Promise<void> => {
  for (let i = 0; i < secs; i++) {
    if (addresses().length > 0 && await clockOk()) { if (relayHost === "") return; try { await lookup(relayHost); return; } catch { /* not yet */ } }
    await Bun.sleep(1000);
  }
};

const evidence = async (): Promise<string> => {
  const j = await run("journalctl", ["-b", "-1", "-p", "warning", "-n", "40", "--no-pager"], { timeoutMs: 15_000 });
  const l = await run("journalctl", ["--list-boots", "--no-pager"], { timeoutMs: 5000 });
  return [`Previous boot, last warnings:`, j.tag === "ok" ? (j.value.stdout.split("\n").filter((x) => !/SRSO|AF_VSOCK|regulatory\.db|systemd-ssh-generator/.test(x)).join("\n").trim() || "(nothing alarming recorded)") : "(journal unavailable)", "", "Recent boots/shutdowns:", l.tag === "ok" ? l.value.stdout.trim() : "(unavailable)",
    "", "A freeze with no kernel panic and a clean end of log usually means a hard reset or power cut; with errors above it, suspect the hardware named there."].join("\n");
};

const fingerprint = async (): Promise<string> => { const r = await run("ssh-keygen", ["-lf", "/etc/ssh/ssh_host_ed25519_key.pub"], { timeoutMs: 5000 }); return r.tag === "ok" ? (r.value.stdout.trim().split(" ")[1] ?? "") : ""; };

export const firstboot = async (paths: Paths, telemetryEndpoint: string): Promise<number> => {
  const cfg = loadConfig(paths.config);
  const confText = await Bun.file(paths.mailConf).text().catch(() => null);
  const parsed = confText === null ? null : parseMailConf(confText);
  const mail: MailConfig | null = parsed !== null && parsed.tag === "ok" ? parsed.value : null;
  if (mail === null && !existsSync(join(paths.var, "acceptance.done"))) sayBad(confText === null ? "NO mail.conf on this machine: no email can be sent. Results stay on this disk." : `mail.conf unusable: ${parsed !== null && parsed.tag === "err" ? parsed.error.why : ""}`);
  const inv = await collectInventory();
  const addrs = (): readonly string[] => addresses();
  const subj = (label: string): string => subjectFor(label, hostname(), addrs());
  const ledger = (() => { try { return openLedger(join(paths.var, "ledger.db")); } catch { return null; } })();
  const mailLog = (m: string): void => { if (m.startsWith("email sent")) { try { ledger?.addEmail(m.slice(12), "sent"); } catch { /* ignore */ } endTick(); sayOk(m); } else if (m.startsWith("email REJECTED")) { try { ledger?.addEmail(m, "rejected"); } catch { /* ignore */ } tick(m.split("\n")[0] ?? m); } else tick(m.split("\n")[0] ?? m); };   // retries update one line instead of flooding the screen
  const note = (label: string, body: string, patienceMs = 0, ephemeral = false): Promise<Delivery> => { try { ledger?.addEmail(subj(label), "queued"); } catch { /* ignore */ } return deliver(paths.var, mail, subj(label), body, mailLog, patienceMs, 30_000, { ephemeral, expand: fillIp }); };
  const removeKey = (): void => { if (!cfg.removeMailKeyAtEnd) return; try { rmSync(paths.mailConf, { force: true }); sayOk("removed the mail key from this disk"); } catch { /* already gone */ } };
  boostRestore(join(paths.var, "boost.orig"));   // turbo is always put back, even after a power cut during the burn
  const finishedMarker = join(paths.var, "acceptance.done");
  await replaySpool(telemetryEndpoint, join(paths.otel, "spool.jsonl"));

  // released by `device-oat release` (a person or the REUSE verdict): a normal machine, never re-tested at boot
  if (existsSync(join(paths.var, "released")) && !existsSync(finishedMarker)) {
    sayOk("this machine was released: it starts normally; run `device-oat retest` to test it again");
    if (mail !== null && pending(paths.var).length > 0) { await waitForNetwork(60, mailHost(confText)); await flush(paths.var, mail, mailLog, fillIp); }
    return 0;
  }
  // acceptance already finished on an earlier boot: never re-test a machine at boot; just deliver anything still queued
  if (existsSync(finishedMarker)) {
    if (isReuseVerdict(readFileSync(finishedMarker, "utf8")) && !existsSync(join(paths.var, "released"))) releaseMachine(paths.var);   // machines finished before this rule existed
    sayOk("acceptance already finished on this machine; run `device-oat test` to repeat it");
    if (mail !== null && pending(paths.var).length > 0) { await waitForNetwork(60, mailHost(confText)); await flush(paths.var, mail, mailLog, fillIp); }
    return 0;
  }

  // 1. what happened to the last run?
  const runs = (() => { try { return readdirSync(paths.runs).sort(); } catch { return []; } })();
  for (const id of runs) {
    const sp = join(paths.runs, id, "state.json"); const st = loadState(sp);
    const rec = recover(st);
    if (rec.tag === "died-during" && st !== null && st.tag === "running") {
      const msg = `Run ${id} stopped unexpectedly during step "${rec.step}"; last sign of life ${rec.lastHeartbeat} (written every 10 s).\n\n${await evidence()}\n\nRun data: ${join(paths.runs, id)}`;
      sayBad(msg); await note("CRASHED", msg);
      saveState(sp, { tag: "crashed", runId: id, step: rec.step, lastHeartbeat: rec.lastHeartbeat, count: 1 });   // reported once, not on every boot
    }
  }

  // 2. first time: system information and how to connect
  const doneMarker = join(paths.var, "firstboot.done");
  writeAtomic(join(paths.var, "phase"), existsSync(doneMarker) ? "testing" : "ready");   // written BEFORE the network wait, so the screen never shows the previous boot's phase
  await waitForNetwork(90, mailHost(confText));
  const startedMarker = join(paths.var, "started.done");
  if (!existsSync(doneMarker)) {
    // first boot of the installed system: prove it boots and has a network, say READY, switch off. The tests start on the NEXT power-on.
    const nic = (() => { try { const n = Object.entries(networkInterfaces()).find(([, l]) => (l ?? []).some((a) => !a.internal && a.family === "IPv4")); return n?.[1]?.[0]?.mac ?? ""; } catch { return ""; } })();
    const body = readyText({ host: hostname(), serial: inv.system.serial, mac: nic, ips: addrs(), fingerprint: await fingerprint(), watchKey: existsSync("/etc/device-oat/watch.pub") || existsSync("/home/s-device-oat/.ssh/authorized_keys"), user: "snshah" });
    sayOk("READY TO TRIAGE"); console.log(body);
    console.log("\n\n    >>>  REMOVE THE USB STICK, THEN PRESS THE POWER BUTTON.  <<<\n    The machine switches off in 60 seconds (waiting for the email to be sent).\n");
    await note("READY TO TRIAGE", body, 10 * 60_000);
    writeAtomic(doneMarker, new Date().toISOString());
    await Bun.sleep(60_000);
    if (cfg.afterFirstRun === "poweroff") await run("systemctl", ["poweroff"], { timeoutMs: 30_000 });
    return 0;
  }
  void run(process.argv[0] ?? "device-oat", ["firmware", "check"], { timeoutMs: 900_000 });   // firmware as early as possible (spec 021): fwupd updates are reported by mail when found
  void run(process.argv[0] ?? "device-oat", ["comply"], { timeoutMs: 900_000 });   // first compliance evidence at once (spec 015); then daily by cron
  // Debian updates that failed or were skipped at install time are tried again now that the machine is on its own disk and network
  let updateLine = readUpdateResult(paths.var);
  if (needsRetry(updateLine)) { sayAsk(`Debian updates did not run at install (${updateLine}). Trying again now.`); updateLine = await applyUpdates(paths.var); (needsRetry(updateLine) ? sayAsk : sayOk)(`Debian updates: ${updateLine}`); }
  if (!existsSync(startedMarker)) {
    const expect = new Date(Date.now() + ({ fast: 0.3, quick: 1, moderate: 0.5, standard: 3, thorough: 10 }[cfg.depth]) * 3600_000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
    const body = `${connectText(hostname(), addrs(), "snshah", expect)}\n\nSYSTEM\n${inv.system.manufacturer} ${inv.system.product} serial ${inv.system.serial}\nCPU ${inv.cpu.model} (${inv.cpu.threads} threads)\nRAM ${inv.memory.totalMiB} MiB\nEmail configured: ${mail !== null ? "yes" : "NO"}\n\nFIRMWARE\n${renderFacts(readFirmwareFacts())}\n\nDebian updates: ${updateLine === "" ? "not recorded (older install)" : updateLine}\nDisks and network are listed in the report.`;
    sayOk("tests starting: sending the current address"); console.log(body);
    await note("TRIAGE STARTED", body, 120_000);
    writeAtomic(startedMarker, new Date().toISOString());
  }

  // 2c. a box that keeps dying during the tests is itself the finding
  const attemptsFile = join(paths.var, "attempts");
  const attempts = (() => { try { return Number(readFileSync(attemptsFile, "utf8")) || 0; } catch { return 0; } })() + 1;
  writeAtomic(attemptsFile, String(attempts));

  const finish = async (label: string, body: string, marker: string): Promise<number> => {
    writeAtomic(finishedMarker, marker);                 // the verdict is persisted BEFORE any delivery attempt: a power cut or a dead mail service can never cause a re-test
    if (isReuseVerdict(label)) { writeAtomic(join(paths.var, "released"), new Date().toISOString()); await applyNormalBoot(); } writeBanner(paths.var);   // from the next start: a normal machine (the screen is stopped after the mail, below)
    writeAtomic(join(paths.var, "final.txt"), `${label}\n\n${body}\n`);
    dropEphemeral(paths.var);
    const d = await note(label, body, 24 * 3600_000);
    switch (d) {
      case "sent": removeKey(); if (cfg.afterFirstRun === "poweroff") { if (isReuseVerdict(label)) { sayOk("REUSE: restarting now as a normal machine"); await run("systemctl", ["reboot"], { timeoutMs: 30_000 }); } else { sayOk("powering off now"); await run("systemctl", ["poweroff"], { timeoutMs: 30_000 }); } } break;
      case "no-mail-config": sayAsk(`no email possible. The verdict is saved in ${join(paths.var, "final.txt")} and on screen. ${isReuseVerdict(label) ? "Restarting" : "Powering off"} in 60 s.`); await Bun.sleep(60_000); if (cfg.afterFirstRun === "poweroff") await run("systemctl", [isReuseVerdict(label) ? "reboot" : "poweroff"], { timeoutMs: 30_000 }); break;
      case "rejected": removeKey(); sayBad(`THE MAIL SERVICE REJECTED THE VERDICT (bad token or unverified sender). Staying on so nothing is lost. Read it with: device-oat report  (or ${join(paths.var, "final.txt")})`); break;
      case "gave-up": sayBad(`could not deliver the email for 24 h. Staying on. The verdict is in ${join(paths.var, "final.txt")}`); break;
    }
    return 0;
  };

  if (attempts > MAX_ATTEMPTS) {
    const msg = `The tests were started ${attempts - 1} times and the machine stopped each time before they finished (power loss, freeze or crash). Treat it as unstable: RETIRE, or retest on other power/cooling.\n\n${await evidence()}\n\nRun data: ${paths.runs}`;
    sayBad(msg); return finish("RETIRE (unstable: crashed " + (attempts - 1) + " times)", msg, "unstable");
  }

  // 3. tests, with a background flusher for the outbox and a heartbeat email every 30 minutes
  const t0 = Date.now();
  const flusher = setInterval(() => { if (mail !== null) void flush(paths.var, mail, () => undefined, fillIp); }, 60_000);
  const heart = setInterval(() => {
    const id = (() => { try { return readdirSync(paths.runs).sort().at(-1) ?? null; } catch { return null; } })();
    const st = id === null ? null : loadState(join(paths.runs, id, "state.json"));
    void note("PROGRESS", `Still running after ${Math.round((Date.now() - t0) / 60000)} min. Step: ${st !== null && st.tag === "running" ? `${st.step} (since ${st.since}, last sign of life ${st.heartbeat})` : "unknown"}.\nIf this email stops arriving, the machine has frozen or lost power.`, 0, true);
  }, 30 * 60_000);
  let res: Awaited<ReturnType<typeof runTests>> | null = null;
  let lastErr = "";
  for (let attempt = 1; attempt <= 2 && res === null; attempt++) {   // a software error gets one retry before it is reported
    try {
      res = await runTests(paths, { depth: cfg.depth, telemetryEndpoint, tjmax: cfg.tjmax, email: false, note: async (s, b) => { const l = s.replace(/:.*/, ""); await note(l, b, 0, l === "START" || l === "HEAT"); } });
    } catch (e: unknown) {
      lastErr = e instanceof Error ? (e.stack ?? e.message) : String(e);
      sayBad(`controller error (try ${attempt} of 2): ${lastErr.split("\n")[0]}`);
      if (attempt < 2) await Bun.sleep(30_000);
    }
  }
  if (res === null) {
    clearInterval(flusher); clearInterval(heart);
    writeAtomic(attemptsFile, String(attempts - 1));    // a software error is not evidence of unstable hardware
    const msg = `The controller itself failed twice (a software or environment error, not a verdict on the hardware):\n${lastErr}\n\nssh in, use device-oat logs, then run: device-oat test`;
    sayBad(msg); return finish("CONTROLLER ERROR (inconclusive)", msg, "error");
  }
  clearInterval(flusher); clearInterval(heart);
  return finish(res.verdict.replaceAll("-", " ").toUpperCase() + (res.heat === null ? "" : ` (${res.heat})`), res.text, res.verdict);
};
