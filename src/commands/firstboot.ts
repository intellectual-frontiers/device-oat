/** `device-oat firstboot`: run by a systemd service on every boot of an installed machine. Needs no login.
 *  1. say what happened to a run that died. 2. first time only: email the system information and how to connect.
 *  3. run the tests (with a heartbeat email). 4. persist the verdict, email it, remove the mail key, power off.
 *  A machine whose acceptance is finished never re-tests itself at boot. */
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { networkInterfaces, hostname } from "node:os";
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

const MAX_ATTEMPTS = 3;

export const addresses = (): readonly string[] =>
  Object.values(networkInterfaces()).flatMap((l) => l ?? []).filter((a) => !a.internal && a.family === "IPv4").map((a) => a.address);

/** The text that tells the owner how to connect and watch. Pure, so it is unit-tested. */
export const connectText = (host: string, addrs: readonly string[], user = "snshah", expectBy = ""): string => [
  `This machine (${host}) has installed Debian 13 and device-oat and is about to start its tests.`,
  ...(expectBy !== "" ? ["", `EXPECT the FINAL email by about ${expectBy}. If nothing arrives by then, treat the machine as frozen: power-cycle it, wait for the next email (it will say CRASHED and where), or read the screen.`] : []), "",
  "HOW TO WATCH IT",
  ...(addrs.length > 0 ? addrs.map((a) => `  ssh ${user}@${a}`) : ["  (no network address yet: check the cable and that the router hands out addresses)"]),
  `  First login: user ${user}, password changeme. You will be asked to change it; the tests keep running meanwhile.`,
  "  If SSH does not answer: check the cable, look up this machine's lease on the router (hostname above), and that you are on a private network (192.168/16, 10/8, 172.16/12).",
  "  Then run:",
  "    device-oat status        where the run is, temperatures, queue of unsent emails",
  "    device-oat logs -f       live messages",
  "    device-oat report        the verdict so far",
  `  Metrics (Prometheus format): http://${addrs[0] ?? "<address>"}:9464/metrics   (private networks only)`,
].join("\n");

/** Subject lines sort and scan in an inbox: verdict first, then which machine. */
export const subjectFor = (label: string, product: string, serial: string, addrs: readonly string[]): string =>
  `${label} | ${product.trim() || "unknown model"} | ${serial.trim().slice(0, 16) || "no serial"} | ${addrs[0] ?? "{ip}"}`;
/** Subjects are composed while offline; the address is filled in when the mail is actually sent. */
export const fillIp = (subject: string): string => subject.replace("{ip}", addresses()[0] ?? "no network");

const clockOk = async (): Promise<boolean> => { const r = await run("timedatectl", ["show", "-p", "NTPSynchronized", "--value"], { timeoutMs: 5000 }); return r.tag === "ok" && r.value.stdout.trim() === "yes"; };
const waitForNetwork = async (secs: number): Promise<void> => { for (let i = 0; i < secs; i++) { if (addresses().length > 0 && await clockOk()) return; await Bun.sleep(1000); } };

const evidence = async (): Promise<string> => {
  const j = await run("journalctl", ["-b", "-1", "-p", "warning", "-n", "40", "--no-pager"], { timeoutMs: 15_000 });
  const l = await run("journalctl", ["--list-boots", "--no-pager"], { timeoutMs: 5000 });
  return [`Previous boot, last warnings:`, j.tag === "ok" ? (j.value.stdout.split("\n").filter((x) => !/SRSO|AF_VSOCK|regulatory\.db|systemd-ssh-generator/.test(x)).join("\n").trim() || "(nothing alarming recorded)") : "(journal unavailable)", "", "Recent boots/shutdowns:", l.tag === "ok" ? l.value.stdout.trim() : "(unavailable)",
    "", "A freeze with no kernel panic and a clean end of log usually means a hard reset or power cut; with errors above it, suspect the hardware named there."].join("\n");
};

export const firstboot = async (paths: Paths, telemetryEndpoint: string): Promise<number> => {
  const cfg = loadConfig(paths.config);
  const confText = await Bun.file(paths.mailConf).text().catch(() => null);
  const parsed = confText === null ? null : parseMailConf(confText);
  const mail: MailConfig | null = parsed !== null && parsed.tag === "ok" ? parsed.value : null;
  if (mail === null && !existsSync(join(paths.var, "acceptance.done"))) sayBad(confText === null ? "NO mail.conf on this machine: no email can be sent. Results stay on this disk." : `mail.conf unusable: ${parsed !== null && parsed.tag === "err" ? parsed.error.why : ""}`);
  const inv = await collectInventory();
  const addrs = (): readonly string[] => addresses();
  const subj = (label: string): string => subjectFor(label, inv.system.product, inv.system.serial || String(inv.machineId), addrs());
  const ledger = (() => { try { return openLedger(join(paths.var, "ledger.db")); } catch { return null; } })();
  const mailLog = (m: string): void => { if (m.startsWith("email sent")) { try { ledger?.addEmail(m.slice(12), "sent"); } catch { /* ignore */ } endTick(); sayOk(m); } else if (m.startsWith("email REJECTED")) { try { ledger?.addEmail(m, "rejected"); } catch { /* ignore */ } tick(m.split("\n")[0] ?? m); } else tick(m.split("\n")[0] ?? m); };   // retries update one line instead of flooding the screen
  const note = (label: string, body: string, patienceMs = 0, ephemeral = false): Promise<Delivery> => { try { ledger?.addEmail(subj(label), "queued"); } catch { /* ignore */ } return deliver(paths.var, mail, subj(label), body, mailLog, patienceMs, 30_000, { ephemeral, expand: fillIp }); };
  const removeKey = (): void => { try { rmSync(paths.mailConf, { force: true }); sayOk("removed the mail key from this disk"); } catch { /* already gone */ } };
  const finishedMarker = join(paths.var, "acceptance.done");
  await replaySpool(telemetryEndpoint, join(paths.otel, "spool.jsonl"));

  // acceptance already finished on an earlier boot: never re-test a machine at boot; just deliver anything still queued
  if (existsSync(finishedMarker)) {
    sayOk("acceptance already finished on this machine; run `device-oat test` to repeat it");
    if (mail !== null && pending(paths.var).length > 0) { await waitForNetwork(60); await flush(paths.var, mail, mailLog, fillIp); }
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
  await waitForNetwork(90);
  const doneMarker = join(paths.var, "firstboot.done");
  if (!existsSync(doneMarker)) {
    const expect = new Date(Date.now() + ({ quick: 1, standard: 3, thorough: 10 }[cfg.depth]) * 3600_000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
    const body = `${connectText(hostname(), addrs(), "snshah", expect)}\n\nSYSTEM\n${inv.system.manufacturer} ${inv.system.product} serial ${inv.system.serial}\nCPU ${inv.cpu.model} (${inv.cpu.threads} threads)\nRAM ${inv.memory.totalMiB} MiB\nEmail configured: ${mail !== null ? "yes" : "NO"}\nDisks and network are listed in the report.`;
    sayOk("first boot from the installed disk: sending the system information"); console.log(body);
    await note("FIRST BOOT OK", body, 120_000);
    writeAtomic(doneMarker, new Date().toISOString());
  }

  // 2c. a box that keeps dying during the tests is itself the finding
  const attemptsFile = join(paths.var, "attempts");
  const attempts = (() => { try { return Number(readFileSync(attemptsFile, "utf8")) || 0; } catch { return 0; } })() + 1;
  writeAtomic(attemptsFile, String(attempts));

  const finish = async (label: string, body: string, marker: string): Promise<number> => {
    writeAtomic(finishedMarker, marker);                 // the verdict is persisted BEFORE any delivery attempt: a power cut or a dead mail service can never cause a re-test
    writeAtomic(join(paths.var, "final.txt"), `${label}\n\n${body}\n`);
    dropEphemeral(paths.var);
    const d = await note(label, body, 24 * 3600_000);
    switch (d) {
      case "sent": removeKey(); if (cfg.afterFirstRun === "poweroff") { sayOk("powering off now"); await run("systemctl", ["poweroff"], { timeoutMs: 30_000 }); } break;
      case "no-mail-config": sayAsk(`no email possible. The verdict is saved in ${join(paths.var, "final.txt")} and on screen. Powering off in 60 s.`); await Bun.sleep(60_000); if (cfg.afterFirstRun === "poweroff") await run("systemctl", ["poweroff"], { timeoutMs: 30_000 }); break;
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
  return finish(res.verdict.replaceAll("-", " ").toUpperCase(), res.text, res.verdict);
};
