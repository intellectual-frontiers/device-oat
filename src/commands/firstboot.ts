/** `device-oat firstboot`: run by a systemd service on every boot of an installed machine. Needs no login.
 *  1. recover: if the last run died, say where. 2. first time only: email the system information and how to connect.
 *  3. run the tests. 4. email the verdict, remove the mail key, power off. */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces, hostname } from "node:os";
import { join } from "node:path";
import { type Paths } from "../core/paths.ts";
import { loadConfig } from "../core/config.ts";
import { run } from "../core/exec.ts";
import { collectInventory } from "../collect/inventory.ts";
import { parseMailConf, type MailConfig } from "../mail/mail.ts";
import { deliver, flush } from "../mail/outbox.ts";
import { loadState, recover } from "../run/state.ts";
import { sayAsk, sayBad, sayOk } from "../ui/screen.ts";
import { runTests } from "./test.ts";

const MAX_ATTEMPTS = 3;

export const addresses = (): readonly string[] =>
  Object.values(networkInterfaces()).flatMap((l) => l ?? []).filter((a) => !a.internal && a.family === "IPv4").map((a) => a.address);

/** The text that tells the owner how to connect and watch. Pure, so it is unit-tested. */
export const connectText = (host: string, addrs: readonly string[], user = "snshah"): string => [
  `This machine (${host}) has installed Debian 13 and device-oat and is about to start its tests.`, "",
  "HOW TO WATCH IT",
  ...(addrs.length > 0 ? addrs.map((a) => `  ssh ${user}@${a}`) : ["  (no network address yet: check the cable)"]),
  `  First login: user ${user}, password changeme. You will be asked to change it; the tests keep running meanwhile.`,
  "  Then run:",
  "    device-oat status        where the run is",
  "    device-oat logs -f       live messages",
  "    device-oat report        the verdict so far",
  `  Metrics (Prometheus format): http://${addrs[0] ?? "<address>"}:9464/metrics   (private networks only)`,
].join("\n");

export const firstboot = async (paths: Paths, telemetryEndpoint: string): Promise<number> => {
  const cfg = loadConfig(paths.config);
  const mail: MailConfig | null = await Bun.file(paths.mailConf).text().then((t) => { const c = parseMailConf(t); return c.tag === "ok" ? c.value : null; }).catch(() => null);
  const note = async (subject: string, body: string, final = false): Promise<void> => { await deliver(paths.var, mail, subject, body, sayAsk, final); };
  if (mail !== null) await flush(paths.var, mail, sayAsk);   // anything a previous boot could not send
  const inv = await collectInventory();
  const tag = String(inv.machineId);

  // 1. what happened to the last run?
  const runs = (() => { try { return readdirSync(paths.runs).sort(); } catch { return []; } })();
  const lastId = runs.at(-1);
  if (lastId !== undefined) {
    const rec = recover(loadState(join(paths.runs, lastId, "state.json")));
    if (rec.tag === "died-during") {
      const msg = `The last run (${lastId}) stopped unexpectedly during step "${rec.step}"; last heartbeat ${rec.lastHeartbeat}. Evidence is in ${join(paths.runs, lastId)}.`;
      sayBad(msg); await note(`${tag}: CRASHED during ${rec.step}`, msg);
    }
  }

  // 2. first time: system information and how to connect
  const doneMarker = join(paths.var, "firstboot.done");
  if (!existsSync(doneMarker)) {
    const body = `${connectText(hostname(), addresses())}\n\nSYSTEM\n${inv.system.manufacturer} ${inv.system.product} serial ${inv.system.serial}\nCPU ${inv.cpu.model} (${inv.cpu.threads} threads)\nRAM ${inv.memory.totalMiB} MiB\nDisks and network are listed in the report.`;
    sayOk("first boot from the installed disk: sending the system information"); console.log(body);
    await note(`${tag}: FIRST BOOT OK`, body);
    writeFileSync(doneMarker, new Date().toISOString());
  }

  // 2b. acceptance already finished on an earlier boot: a machine in service is never re-tested at boot
  const finished = join(paths.var, "acceptance.done");
  if (existsSync(finished)) { sayOk("acceptance already finished on this machine; run `device-oat test` to repeat it"); return 0; }
  // 2c. a box that keeps dying during the tests is itself the finding: stop after MAX_ATTEMPTS instead of looping forever
  const attemptsFile = join(paths.var, "attempts");
  const attempts = (() => { try { return Number(readFileSync(attemptsFile, "utf8")) || 0; } catch { return 0; } })() + 1;
  writeFileSync(attemptsFile, String(attempts));
  if (attempts > MAX_ATTEMPTS) {
    const msg = `The tests were started ${attempts - 1} times and the machine stopped each time before they finished (power loss, freeze or crash). Treat it as unstable: RETIRE, or retest on other power/cooling. Evidence: ${paths.runs} and \`journalctl -b -1\`.`;
    sayBad(msg); await note(`${tag}: FINAL: RETIRE (unstable, ${attempts - 1} crashed attempts)`, msg, true); writeFileSync(finished, "unstable");
    return 0;
  }

  // 3. tests
  const res = await runTests(paths, { depth: cfg.depth, telemetryEndpoint, tjmax: cfg.tjmax, email: false });
  await note(`${tag}: FINAL: ${res.verdict}`, res.text, true);
  writeFileSync(finished, res.verdict);   // blocks until the service accepted it: never power off first

  // 4. finish: the mail key must not stay on a machine that is going into service
  if (cfg.removeMailKeyAtEnd) { try { rmSync(paths.mailConf); sayOk("removed the mail key from this disk"); } catch { /* already gone */ } }
  if (cfg.afterFirstRun === "poweroff") { sayOk("powering off now"); await run("systemctl", ["poweroff"], { timeoutMs: 30_000 }); }
  return 0;
};
