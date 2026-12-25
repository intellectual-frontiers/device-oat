#!/usr/bin/env bun
/** device-ops: device/hardware operational acceptance test controller. */
import { VERSION } from "./version.ts";
import { expectations } from "../model/expected.ts";
import { hostname } from "node:os";
import { subjectFor } from "./mail/subject.ts";
import { liveAddresses, captureCtx } from "./mail/compose.ts";
import { fleetMail } from "./mail/fleet-message.ts";
import { spawn, spawnSync } from "node:child_process";
import { loginWatch } from "./commands/loginwatch.ts";
import { ensureCommand, installCommand, uninstallCommand } from "./commands/install.ts";
import { rootCommand } from "./commands/root.ts";
import { BIN, ROOT_BIN, UPGRADE_SUDOERS_PATH, fleetVerbs, isLoginName, sudoersText, upgradeRuleText } from "./update/sudoers.ts";
import { upgradePackagesCommand, binaryFingerprint, upgradeCommand, selfcheckCommand } from "./commands/updatecmd.ts";
import { guardedRun, resolveTool, TOOLS, withSystemPath } from "./commands/guard.ts";
import { realHost } from "./live/host.ts";
import { describe, differences, readLive } from "./live/reader.ts";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { loadState } from "./run/state.ts";
import { acceptanceVm } from "./commands/acceptance-vm.ts";
import { normaliseBody } from "./mail/compose.ts";
import { runTop } from "./ui/top/run.ts";
import { pending } from "./mail/outbox.ts";
import { join } from "node:path";
import { loadConfig } from "./core/config.ts";
import { factAttributes, readFirmwareFacts, renderFacts } from "./collect/firmware-facts.ts";
import { overlayYaml } from "./otel/forward.ts";
import { assertNever } from "./core/result.ts";
import { defaultPaths } from "./core/paths.ts";
import { interrogate } from "./commands/interrogate.ts";
import { parseMailConf, send } from "./mail/mail.ts";
import { runTests } from "./commands/test.ts";
import { firmware } from "./commands/firmware.ts";
import { otelBrowser } from "./commands/otel.ts";
import { wipeTest } from "./commands/wipe-test.ts";
import { RULES } from "./evaluate/rules.ts";
import { querySql } from "./ledger/ledger.ts";
import { snapshot, vanished } from "./osq/components.ts";
import { logsArgs } from "./commands/logs.ts";
import { deliver } from "./mail/outbox.ts";
import { checksFile, comply, evidenceReport, snapshotFile } from "./compliance/run.ts";
import { ingestEvidence } from "./compliance/ingest.ts";
import { deviceStatus } from "./install/status.ts";
import { enrollmentOf, enrollmentText } from "./install/enroll.ts";
import { VIEWS_DIR } from "./ledger/meta.ts";
import { loadViews } from "./ledger/views.ts";
import { readTlsInfo } from "./install/tls.ts";
import { reportLabel, reportOf, reportText } from "./compliance/report.ts";
import { sendNotice } from "./commands/notice.ts";
import { forensicsMain } from "./forensics/main.ts";
import { readinessDrill } from "./commands/readiness-drill.ts";
import { noteRehearsal } from "./readiness/rehearsal.ts";
import { readinessCommand } from "./commands/readiness.ts";

export type Command =
  | { readonly tag: "interrogate"; readonly email: boolean }
  | { readonly tag: "test"; readonly depth: "fast" | "quick" | "moderate" | "standard" | "thorough"; readonly full: boolean }
  | { readonly tag: "simtemp"; readonly value: string }
  | { readonly tag: "wipe-test"; readonly disk: string; readonly confirmSerial: string | null }
  | { readonly tag: "status"; readonly json: boolean }
  | { readonly tag: "enroll"; readonly json: boolean }
  | { readonly tag: "bundle" }
  | { readonly tag: "acceptance-vm"; readonly json: boolean; readonly systemFaults: boolean; readonly force: boolean }
  | { readonly tag: "weekly" }
  | { readonly tag: "soak"; readonly now: boolean }
  | { readonly tag: "upgrade"; readonly check: boolean; readonly version: string | null }
  | { readonly tag: "upgrade-packages" }
  | { readonly tag: "sudoers"; readonly allowUpgrade: string | null }
  | { readonly tag: "login-watch" }
  | { readonly tag: "install"; readonly from: string | null; readonly account: string | null; readonly group: string | null; readonly home: string | null }
  | { readonly tag: "uninstall" }
  | { readonly tag: "ensure"; readonly from: string | null }
  | { readonly tag: "logins" }
  | { readonly tag: "root"; readonly verb: string }
  | { readonly tag: "selfcheck" }
  | { readonly tag: "tools"; readonly cron: boolean }
  | { readonly tag: "otel" }
  | { readonly tag: "firmware"; readonly sub: "check" | "ensure"; readonly flash: boolean }
  | { readonly tag: "otel-config" }
  | { readonly tag: "top"; readonly once: boolean; readonly kiosk: boolean; readonly ascii: boolean }
  | { readonly tag: "logs"; readonly follow: boolean }
  | { readonly tag: "firmware-facts" }
  | { readonly tag: "comply" }
  | { readonly tag: "rehearse" }
  | { readonly tag: "readiness-drill"; readonly mail: boolean }
  | { readonly tag: "readiness"; readonly json: boolean; readonly oscal: boolean; readonly banner: boolean; readonly mail: boolean }
  | { readonly tag: "comply-ingest" }
  | { readonly tag: "evidence" }
  | { readonly tag: "forensics"; readonly sub: string }
  | { readonly tag: "sql"; readonly query: string }
  | { readonly tag: "drift" }
  | { readonly tag: "live" }
  | { readonly tag: "rules"; readonly runId: string | null }
  | { readonly tag: "notify"; readonly subject: string; readonly body: string }
  | { readonly tag: "report"; readonly runId: string | null }
  | { readonly tag: "paths" }
  | { readonly tag: "version" }
  | { readonly tag: "help" }
  | { readonly tag: "unknown"; readonly given: string };

export const parseArgs = (argv: readonly string[]): Command => {
  const [cmd, ...rest] = argv;
  const flag = (name: string): string | null => { const i = rest.indexOf(name); return i >= 0 ? (rest[i + 1] ?? null) : null; };
  switch (cmd) {
    case undefined: case "help": case "--help": case "-h": return { tag: "help" };
    case "version": case "--version": return { tag: "version" };
    case "interrogate": return { tag: "interrogate", email: !rest.includes("--no-email") };
    case "test": { const d = flag("--depth"); return { tag: "test", depth: d === "fast" || d === "quick" || d === "moderate" || d === "thorough" || d === "standard" ? d : "fast", full: flag("--load") === "full" }; }
    case "simtemp": return { tag: "simtemp", value: rest[0] ?? "off" };
    case "wipe-test": return { tag: "wipe-test", disk: rest[0] ?? "", confirmSerial: flag("--confirm") };
    case "status": return { tag: "status", json: rest.includes("--json") };
    case "enroll": return { tag: "enroll", json: rest.includes("--json") };
    case "bundle": return { tag: "bundle" };
    case "acceptance-vm": return { tag: "acceptance-vm", json: rest.includes("--json"), systemFaults: !rest.includes("--no-system-faults"), force: rest.includes("--force") };
    case "weekly": return { tag: "weekly" };
    case "soak": return { tag: "soak", now: rest.includes("--now") };
    case "upgrade": return { tag: "upgrade", check: rest.includes("--check"), version: flag("--version") };
    case "upgrade-packages": return { tag: "upgrade-packages" };
    case "sudoers": return { tag: "sudoers", allowUpgrade: flag("--allow-upgrade") };
    case "login-watch": return { tag: "login-watch" };
    case "install": return { tag: "install", from: flag("--from"), account: flag("--account"), group: flag("--group"), home: flag("--home") };
    case "ensure": return { tag: "ensure", from: flag("--from") };
    case "uninstall": return { tag: "uninstall" };
    case "logins": return { tag: "logins" };
    case "root": return { tag: "root", verb: rest[0] ?? "" };
    case "selfcheck": return { tag: "selfcheck" };
    case "tools": return { tag: "tools", cron: rest.includes("--cron") };
    case "otel": return { tag: "otel" };
    case "firmware": return { tag: "firmware", sub: rest[0] === "ensure" ? "ensure" : "check", flash: rest.includes("--flash") };
    case "otel-config": return { tag: "otel-config" };
    case "top": return { tag: "top", once: rest.includes("--once"), kiosk: rest.includes("--kiosk"), ascii: rest.includes("--ascii") };
    case "firmware-facts": return { tag: "firmware-facts" };
    case "comply": return { tag: "comply" };
    case "rehearse": return { tag: "rehearse" };
    case "readiness-drill": return { tag: "readiness-drill", mail: !rest.includes("--no-mail") };
    case "readiness": return { tag: "readiness", json: rest.includes("--json"), oscal: rest.includes("--oscal"), banner: rest.includes("--banner"), mail: !rest.includes("--no-mail") };
    case "comply-ingest": return { tag: "comply-ingest" };
    case "evidence": return { tag: "evidence" };
    case "forensics": return { tag: "forensics", sub: rest[0] ?? "check" };
    case "sql": return { tag: "sql", query: rest.join(" ") };
    case "drift": return { tag: "drift" };
    case "live": return { tag: "live" };
    case "rules": return { tag: "rules", runId: rest[0] ?? null };
    case "notify": return { tag: "notify", subject: rest[0] ?? "(no subject)", body: normaliseBody(rest[1] ?? "") };
    case "logs": return { tag: "logs", follow: rest.includes("-f") };
    case "report": return { tag: "report", runId: rest[0] ?? null };
    case "paths": return { tag: "paths" };
    default: return { tag: "unknown", given: cmd };
  }
};

const HELP_OAT = `device-ops oat: acceptance tests for a machine

  device-ops oat interrogate [--no-email]   read-only inventory and health check; safe on a machine in service
  device-ops oat test [--depth fast|quick|moderate|standard|thorough] [--load full]   memory, CPU and disk read tests with heat protection
  device-ops oat wipe-test <disk> --confirm <serial>      destructive wipe and surface test of a non-system disk (in progress)
  device-ops oat simtemp <C|off>            TEST ONLY: simulate a CPU temperature to exercise the heat governor
  device-ops oat acceptance-vm [--json]     FAST functional check of the software on a VM (not a hardware verdict; refuses on physical machines)
  device-ops oat firmware check|ensure [--flash]  firmware behind? check reads only; ensure installs through safety gates or emails how (spec 011)
  device-ops oat soak                       the long second-tier test, run at night by cron after a fast test left a marginal machine (does nothing otherwise)
  device-ops oat weekly                     the moderate read-only check that cron runs every week and emails
  device-ops oat top [--once] [--ascii]     live full-screen view (console and SSH); q quits, the test is never affected
  device-ops oat status [--json]            the latest run, in brief (JSON for scripts and AI assistants)
  device-ops oat bundle                     tar.gz of reports, logs, ledger, journal, metrics on stdout
  device-ops oat logs [-f]                  messages from the controller and collector (live with -f)
  device-ops oat sql "<select ...>"         query the ledger (runs, findings, components, emails, flight) as JSON
  device-ops oat rules [run-id]             verdict rules as SQL: rows appear only for what is wrong, each with its rerunnable query
  device-ops oat drift                      compare the parts now with the accepted parts list
  device-ops oat live                       compare this machine with what the records say it is (read-only, never fixes)
  device-ops oat report [run-id]            print a saved report
  device-ops oat readiness-drill [--no-mail]   raise a synthetic fault in a scratch folder and prove the alarm path: state machine, banner, ledger, OSCAL, mail (spec 033 FR-021)
  device-ops oat rehearse   note the running daemons before a reboot rehearsal; the next readiness run after the boot compares (spec 033 FR-015)
  device-ops oat readiness [--json|--oscal|--banner] [--no-mail]   continuous operational readiness (CORS): state of power, storage, memory, cpu-thermal, network, clock-os and firmware; mails on a change (spec 033)
  device-ops oat comply                     compliance evidence as OpenTelemetry records (root; daily by a timer)
  device-ops oat comply-ingest              put that evidence into the ledger (tables oat_controls, oat_snapshots) so SQL can ask for it
  device-ops version                    the version of this program
`;

const HELP_OPS = `device-ops: set up, keep and test a machine (the acceptance tests are the commands of device-ops oat)

  sudo device-ops install [--from DIR] [--account NAME] [--group G] [--home DIR]   set up the one account (default s-device-ops, its own group, /home/NAME), its directories and pinned sudo rules; uninstall removes them
  sudo device-ops ensure [--from DIR]   use the osquery and OpenTelemetry collector that are there or install them device-wide; install or upgrade device-query in /opt/device-query and device-ops in the account's home; write the units
  device-ops otel                       browse this machine's telemetry (traces, metrics, logs) in a terminal UI (otel-tui)
  device-ops upgrade [--check] [--version X]   replace this program with the latest release (or X): sha256 checked against the published digest, self-checked, rolled back on trouble; then ensure brings device-ops and device-query along
  device-ops upgrade-packages                Package upgrade with the distribution's package manager (no removals), says if a reboot is needed
  device-ops enroll [--json]            first contact without mail: host key, certificate to pin, ledger contract, verbs and contributed views as one typed record (no secret)
  device-ops paths                      where configuration, code and state live
  device-ops logins                     the latest login events
  device-ops version                    the version of this program
`;

const stateLine = (f: string): string => {
  const st = loadState(f);
  if (st === null) return "no state";
  switch (st.tag) {
    case "pending": return "starting";
    case "running": return `step ${st.step} since ${st.since}, last sign of life ${st.heartbeat} (${Math.max(0, Math.round((Date.now() - Date.parse(st.heartbeat)) / 1000))} s ago)`;
    case "finished": return `finished ${st.at}: ${st.verdict}`;
    case "crashed": return `CRASHED during ${st.step}, last sign of life ${st.lastHeartbeat}`;
  }
};
const latestRun = (runs: string): string | null => { try { return readdirSync(runs).sort().at(-1) ?? null; } catch { return null; } };

/** The commands that are top level `device-ops` commands; every other command is an acceptance test, run as `device-ops oat <command>`. `help`, `version` and `unknown` are both. */
const OPS_TAGS: ReadonlySet<string> = new Set(["enroll", "install", "uninstall", "ensure", "root", "upgrade", "upgrade-packages", "sudoers", "login-watch", "logins", "selfcheck", "otel", "otel-config", "paths"]);
const BOTH_TAGS: ReadonlySet<string> = new Set(["help", "version", "unknown"]);

export const main = async (argv: readonly string[]): Promise<number> => {
  const oat = argv[0] === "oat";
  const cmd = parseArgs(oat ? argv.slice(1) : argv);
  if (!BOTH_TAGS.has(cmd.tag) && OPS_TAGS.has(cmd.tag) === oat) { console.error(oat ? `${argv[1] ?? ""} is a top level command: run it as \`device-ops ${argv.slice(1).join(" ")}\`` : `${argv[0] ?? ""} is an acceptance test: run it as \`device-ops oat ${argv.join(" ")}\``); return 2; }
  const program = "device-ops";
  const paths = defaultPaths();
  if ((cmd.tag === "status" || cmd.tag === "report" || cmd.tag === "logs") && existsSync(paths.var)) { try { readdirSync(paths.var); } catch { console.error("device-ops: cannot read /var/device-ops as this user. Use: sudo device-ops " + cmd.tag + "  (or join the adm group)"); return 3; } }
  switch (cmd.tag) {
    case "help": console.log(oat ? HELP_OAT : `${HELP_OPS}\n${HELP_OAT}`); return 0;
    case "version": console.log(`${program} ${VERSION}`); return 0;
    case "unknown": console.error(`unknown command: ${cmd.given}\n\n${HELP_OPS}\n${HELP_OAT}`); return 2;
    case "paths": console.log(JSON.stringify(paths, null, 2)); return 0;
    case "enroll": {   // no secret in it: the reader password stays behind `root db-access`
      const ctx = captureCtx(), loaded = loadViews(VIEWS_DIR);
      for (const x of loaded.refused) console.error(`view ${x.file} refused: ${x.why}`);
      const e = enrollmentOf({ host: ctx.host, machineId: ctx.machineId ?? "", addresses: liveAddresses(), sshHostKeyFingerprint: ctx.fingerprint, tls: readTlsInfo(), views: loaded.views });
      console.log(cmd.json ? JSON.stringify(e) : enrollmentText(e)); return 0;
    }
    case "interrogate": {
      const res = await interrogate(paths, { telemetryEndpoint: "http://127.0.0.1:4318", tjmax: null });
      console.log(res.text);
      if (cmd.email && existsSync(paths.mailConf)) {
        const cfg = parseMailConf(await Bun.file(paths.mailConf).text());
        if (cfg.tag === "ok") {
          const subject = subjectFor(`INTERROGATION ${res.runId}`, hostname(), liveAddresses()), addrs = liveAddresses(), ctx = captureCtx(), at = new Date().toISOString();
          const m = fleetMail({ messageId: crypto.randomUUID(), subject, body: res.text, queuedAt: at, ctx, addresses: addrs, data: { runId: res.runId } }, at);
          const s = await send(cfg.value, subject, m.text, m.attachments, m.html); console.log(s.tag === "ok" ? s.value : `email failed: ${s.error.why}`); }
        else console.log(`email not sent: ${cfg.error.why}`);
      }
      return 0;
    }
    case "report": {
      const dirs = (() => { try { return readdirSync(paths.runs).sort().reverse(); } catch { return []; } })();
      const id = cmd.runId ?? dirs.find((d) => existsSync(join(paths.runs, d, "report.txt"))) ?? null;
      const f = id === null ? null : join(paths.runs, id, "report.txt");
      const latest = dirs[0];
      if (f !== null && existsSync(f)) {
        if (cmd.runId === null && latest !== undefined && latest !== id) console.log(`(run ${latest} is still in progress: ${stateLine(join(paths.runs, latest, "state.json"))}; showing the last finished report, run ${id})\n`);
        console.log(await Bun.file(f).text()); return 0;
      }
      const fin = join(paths.var, "final.txt");
      if (existsSync(fin)) { console.log(await Bun.file(fin).text()); return 0; }
      console.error(latest !== undefined ? `no finished report yet. Run ${latest}: ${stateLine(join(paths.runs, latest, "state.json"))}` : "no runs yet"); return 1;
    }
    case "otel-config": {   // run by the collector unit before start: writes the forwarding overlay
      writeFileSync(join(paths.var, "otel-overlay.yaml"), overlayYaml(loadConfig(paths.config).otlpForward, { ...factAttributes(readFirmwareFacts()), "host.name": hostname() }));
      return 0;
    }
    case "firmware": {
      const cfg = loadConfig(paths.config);
      return firmware(cmd.sub, cfg.firmwareAutoUpdate, async (subject, body) => { await Bun.spawn([process.argv[0] ?? "device-ops", "oat", "notify", subject, body], { stdout: "inherit", stderr: "inherit" }).exited; }, cmd.flash);
    }
    case "forensics": return forensicsMain(cmd.sub);
    case "comply-ingest": { const r = ingestEvidence(join(paths.var, "ledger.db"), checksFile, snapshotFile); console.log(`ledger: ${r.controls} new control results, ${r.snapshots} new snapshots`); return 0; }
    case "readiness-drill": { const r = await readinessDrill(paths, cmd.mail); for (const s of r.steps) console.log(`${s.ok ? "PASS" : "FAIL"}  ${s.step}: ${s.detail}`); console.log(r.ok ? "drill passed: the alarm path works" : "drill FAILED: the alarm path is broken"); return r.ok ? 0 : 1; }
    case "rehearse": { const p = await noteRehearsal(paths.var, new Date().toISOString(), (readFileSync("/proc/sys/kernel/random/boot_id", "utf8")).trim()); console.log(`rehearsal noted: ${p.daemons.length} daemons are running and enabled`); return 0; }
    case "readiness": return readinessCommand(paths, { json: cmd.json, oscal: cmd.oscal, banner: cmd.banner, mail: cmd.mail, telemetryEndpoint: "http://127.0.0.1:4318" });
    case "comply": {
      if (process.getuid?.() !== 0) { console.error("run as root (it reads /etc/shadow and sshd settings): sudo device-ops oat comply"); return 1; }
      const r = await comply();
      console.log(`compliance run ${r.runId}: ${r.pass} pass, ${r.fail} fail, ${r.unknown} unknown; ${r.snapshotQueries} osquery snapshots`);
      for (const x of r.results.filter((y) => y.result !== "pass")) console.log(`  ${x.result.toUpperCase()} ${x.check.id}: ${x.check.title} -> ${x.check.remediation}`);
      const rep = reportOf(r);   // @satisfies 032-FR-008
      await sendNotice(paths, reportLabel(rep), reportText(rep), { complianceReport: { ...rep } });
      return 0;
    }
    case "evidence": console.log(evidenceReport()); return 0;
    case "firmware-facts": console.log(renderFacts(readFirmwareFacts())); return 0;
    case "otel": return otelBrowser(paths);
    case "upgrade": return upgradeCommand(paths, cmd.check ? "check" : "now", cmd.version);
    case "upgrade-packages": return upgradePackagesCommand(paths);
    case "login-watch": return loginWatch(paths);
    case "ensure": return ensureCommand(process.execPath, cmd.from);
    case "install": return installCommand(process.execPath, cmd.from, { ...(cmd.account === null ? {} : { name: cmd.account }), ...(cmd.group === null ? {} : { group: cmd.group }), ...(cmd.home === null ? {} : { home: cmd.home }) });   // @satisfies 031-FR-002
    case "uninstall": return uninstallCommand();
    case "logins": { try { console.log(readFileSync(join(paths.var, "logins.log"), "utf8").trim().split("\n").slice(-40).join("\n")); } catch { console.log("no login events seen yet (the login-watch service writes them as they happen)"); } return 0; }
    case "sudoers": {
      if (cmd.allowUpgrade === null) { process.stdout.write(sudoersText()); return 0; }
      if (!isLoginName(cmd.allowUpgrade)) { console.error(`not a login name: ${cmd.allowUpgrade}`); return 2; }
      if (process.getuid?.() !== 0) { console.error("run with sudo: sudo device-ops sudoers --allow-upgrade USER"); return 1; }
      writeFileSync(`${UPGRADE_SUDOERS_PATH}.new`, upgradeRuleText(cmd.allowUpgrade), { mode: 0o440 });
      if (spawnSync("visudo", ["-cf", `${UPGRADE_SUDOERS_PATH}.new`]).status !== 0) { rmSync(`${UPGRADE_SUDOERS_PATH}.new`, { force: true }); console.error("visudo refused the rule; nothing changed"); return 1; }
      renameSync(`${UPGRADE_SUDOERS_PATH}.new`, UPGRADE_SUDOERS_PATH); console.log(`${cmd.allowUpgrade} may now run, without a password: ${fleetVerbs.map((v) => `sudo -n ${ROOT_BIN} root ${v}`).join("; ")}`); return 0;
    }
    case "root": return rootCommand(paths, cmd.verb,
      async () => { spawn(BIN, ["oat", "soak", "--now"], { detached: true, stdio: "ignore" }).unref(); console.log("the soak was started in the background; its verdict comes by mail"); return 0; },);
    case "selfcheck": return selfcheckCommand(paths);
    case "tools": {
      if (cmd.cron) { const r = spawnSync(process.execPath, ["tools"], { env: { PATH: "/usr/bin:/bin" }, encoding: "utf8" }); console.log(`as cron starts it (PATH=/usr/bin:/bin):\n${r.stdout}`); return r.status ?? 1; }   // read-only proof that scheduled jobs find their tools
      for (const t of TOOLS) console.log(`${t}\t${resolveTool(t, process.env["PATH"] ?? "") ?? "MISSING"}`); return 0; }
    case "soak": {   // @satisfies 022-FR-006
      const marker = join(paths.var, "soak.pending");
      if (cmd.now && !existsSync(marker)) writeFileSync(marker, `${new Date().toISOString()} requested with --now`);
      if (!existsSync(marker)) { console.log("soak: nothing pending"); return 0; }
      const id = latestRun(paths.runs); const st = id === null ? null : loadState(join(paths.runs, id, "state.json"));
      if (st !== null && st.tag === "running" && Date.now() - Date.parse(st.heartbeat) < 120_000) { console.log("soak: a run is active; skipping"); return 0; }
      rmSync(marker, { force: true });
      return guardedRun(paths, "night soak", marker, async () => { const r = await runTests(paths, { depth: "standard", telemetryEndpoint: "http://127.0.0.1:4318", tjmax: null, email: true, maxLevel: 75 }); return r.verdict === "retire" ? 1 : 0; });
    }
    case "weekly": {   // run by cron/anacron: a moderate, read-only check that emails its report; never powers off, never overlaps a run,
      const id = latestRun(paths.runs); const st = id === null ? null : loadState(join(paths.runs, id, "state.json"));
      if (st !== null && st.tag === "running" && Date.now() - Date.parse(st.heartbeat) < 120_000) { console.log("weekly: a run is active; skipping"); return 0; }
      return guardedRun(paths, "weekly check", null, async () => { const r = await runTests(paths, { depth: "moderate", telemetryEndpoint: "http://127.0.0.1:4318", tjmax: null, email: true, maxLevel: 75 }); return r.verdict === "retire" ? 1 : 0; });
    }
    case "simtemp": {   // TEST ONLY: pretend the CPU is this hot (any run that used it says SIMULATED in its report and mail)
      const f = join(paths.var, "simtemp");
      if (cmd.value === "off") { try { rmSync(f, { force: true }); } catch { /* none */ } console.log("simulated temperature off"); return 0; }
      if (!Number.isFinite(Number(cmd.value))) { console.error("usage: device-ops oat simtemp <celsius|off>"); return 2; }
      writeFileSync(f, cmd.value); console.log(`simulated CPU temperature ${cmd.value} C (TEST ONLY; reports will say SIMULATED)`); return 0;
    }
    case "top": return runTop({ once: cmd.once, kiosk: cmd.kiosk, ascii: cmd.ascii, view: "main" });
    case "acceptance-vm": return acceptanceVm(paths, { json: cmd.json, systemFaults: cmd.systemFaults, force: cmd.force, clock: 4 });
    case "bundle": {   // everything an investigator needs, streamed as a tar.gz on stdout; no secrets (mail.conf lives in /etc and is never included)
      const r = Bun.spawnSync(["sh", "-c", 'd=$(mktemp -d) && journalctl -b --no-pager > "$d/journal-this-boot.txt" 2>&1; journalctl -b -1 --no-pager > "$d/journal-previous-boot.txt" 2>&1; journalctl -k -b --no-pager > "$d/kernel-log.txt" 2>&1; hostname -I > "$d/addresses.txt"; curl -s --max-time 5 http://127.0.0.1:9464/metrics > "$d/metrics-now.txt" 2>&1; cp -a /var/lib/device-ops-forensics "$d/forensics" 2>/dev/null; mkdir -p "$d/job-logs"; for f in $(find "$0" -name "*.log" -path "*logs*" 2>/dev/null); do tr "\\r\\b" "\\n\\n" < "$f" | grep -v "^ *$" | tail -c 20000 > "$d/job-logs/$(echo "$f" | tr "/" "_")" 2>/dev/null; done; tar -czf - --exclude=outbox --exclude="*/logs/*.log" -C "$0" . -C "$d" . 2>"$d/tar.err"; rc=$?; [ -s "$d/tar.err" ] && { echo "bundle: some files could not be read, so they are missing from the bundle:" >&2; cat "$d/tar.err" >&2; }; rm -rf "$d"; exit $rc', paths.var], { stdout: "inherit", stderr: "inherit" });
      return r.exitCode ?? 1;
    }
    case "status": {
      const sh = (c: string): string => { const r = Bun.spawnSync(["sh", "-c", c]); return r.stdout.toString().trim(); };
      const id = latestRun(paths.runs);
      if (cmd.json) {
        const st = id === null ? null : loadState(join(paths.runs, id, "state.json"));
        console.log(JSON.stringify({ host: sh("hostname"), addresses: sh("hostname -I").split(" ").filter((a) => a !== ""), uptime: sh("uptime -p"), finished: st?.tag === "finished", verdict: st?.tag === "finished" ? st.verdict : null, run: id, state: st, services: { collector: sh("systemctl is-active otelcol-contrib"), ssh: sh("systemctl is-active ssh") }, unsentEmails: pending(paths.var).length, deviceStatus: deviceStatus(join(paths.var, "ledger.db"), { units: { collector: sh("systemctl is-active otelcol-contrib"), ssh: sh("systemctl is-active ssh"), deviceQuery: sh(`XDG_RUNTIME_DIR=/run/user/$(id -u) systemctl --user is-active device-ops-pgdbp.service`) }, mailQueue: pending(paths.var).length, pendingUpgrade: (() => { try { return readFileSync(join(paths.var, "upgrade.pending"), "utf8").trim(); } catch { return ""; } })() }), at: new Date().toISOString(), report: (() => { try { const rid = id === null ? null : existsSync(join(paths.runs, id, "report.txt")) ? id : readdirSync(paths.runs).sort().reverse().find((d) => existsSync(join(paths.runs, d, "report.txt"))) ?? null; return readFileSync(rid === null ? join(paths.var, "final.txt") : join(paths.runs, rid, "report.txt"), "utf8").slice(0, 12_000); } catch { return null; } })() }));
        return 0;
      }
      const lines = [
        `machine     ${sh("hostname")}   ${sh("uptime -p")}`,
        `software    device-ops ${VERSION}, binary sha256 ${binaryFingerprint(paths).slice(0, 16)}...`,   // @satisfies 024-FR-018
        `addresses   ${sh("hostname -I") || "none (no network)"}`,
        `run         ${id === null ? "none yet" : `${id}: ${stateLine(join(paths.runs, id, "state.json"))}`}`,
        `temperature ${sh("sensors 2>/dev/null | grep -Ei 'Package id 0|Tctl|Core 0' | head -2 | tr -s ' ' | paste -sd,") || "no sensor"}`,
        `services    collector=${sh("systemctl is-active otelcol-contrib")}  ssh=${sh("systemctl is-active ssh")}`,
        `email       ${existsSync(paths.mailConf) ? "mail.conf present" : "NO mail.conf (key removed or never installed)"}; waiting to send: ${pending(paths.var).length}`,
        `final       ${existsSync(join(paths.var, "final.txt")) ? "saved: run device-ops oat report" : "not yet"}`,
      ];
      console.log(lines.join("\n")); return 0;
    }
    case "test": { const r = await runTests(paths, { depth: cmd.depth, telemetryEndpoint: "http://127.0.0.1:4318", tjmax: null, email: true, fullLoad: cmd.full }); return r.verdict === "retire" ? 1 : 0; }
    case "wipe-test": return wipeTest(paths, cmd.disk, cmd.confirmSerial, "standard");
    case "notify": {
      const mail = await Bun.file(paths.mailConf).text().then((t) => { const c = parseMailConf(t); return c.tag === "ok" ? c.value : null; }).catch(() => null);
      const sent = await deliver(paths.var, mail, cmd.subject, cmd.body, (() => { let last = ""; return (m: string): void => { const calm = m.startsWith("email not sent (will retry)") ? `email "${cmd.subject}" is waiting for the mail service; it keeps trying in the background (nothing for you to do)` : m; const k = calm.replace(/\d+/g, "#"); if (k !== last) { console.log(calm); last = k; } }; })(), 600_000);
      return sent === "sent" ? 0 : 1;
    }
    case "sql": {
      try { console.log(JSON.stringify(querySql(join(paths.var, "ledger.db"), cmd.query), null, 2)); return 0; } catch (e: unknown) { console.error(existsSync(join(paths.var, "ledger.db")) ? `device-ops oat sql: ${e instanceof Error ? e.message : String(e)}` : "device-ops oat sql: no ledger yet (it is created by the first test run)"); return 2; }
    }
    case "rules": {
      const led = join(paths.var, "ledger.db");
      let runId = cmd.runId;
      try { runId ??= String(querySql(led, "select run_id from oat_runs order by started_at desc limit 1")[0]?.["run_id"] ?? ""); } catch { /* no ledger */ }
      if (runId === null || runId === "") { console.log("no run in the ledger yet"); return 1; }
      let bad = 0;
      for (const rule of RULES) {
        let rows: readonly Record<string, unknown>[] = [];
        try { rows = querySql(led, rule.sql(runId)); } catch (e: unknown) { console.log(`ERROR  ${rule.name}: ${e instanceof Error ? e.message : String(e)}`); bad++; continue; }
        if (rows.length === 0) console.log(`ok     ${rule.name}`);
        else { bad += rule.severity === "fail" ? 1 : 0; console.log(`${rule.severity.toUpperCase().padEnd(6)} ${rule.name}: ${rule.why}\n       rerun: device-ops oat sql "${rule.sql(runId)}"\n${rows.map((r) => `       ${JSON.stringify(r)}`).join("\n")}`); }
      }
      return bad === 0 ? 0 : 1;
    }
    case "live": {
      const lines = await readLive(realHost(process.env["DEVICE_OAT_ROOT"] ?? "/"), expectations);
      for (const l of lines) console.log(`${l.outcome.kind === "agrees" ? "ok      " : l.outcome.kind === "skipped" ? "skipped " : "DIFFERS "}${l.expectation.id}: ${l.expectation.words}: ${describe(l.outcome)}  [${l.expectation.source}]`);
      const diff = differences(lines);
      console.log(diff.length === 0 ? "the machine agrees with the records" : `${diff.length} difference${diff.length === 1 ? "" : "s"} from the records; nothing was changed`);
      return diff.length === 0 ? 0 : 1;
    }
    case "drift": {
      if (process.getuid?.() !== 0) { console.error("device-ops oat drift needs root (memory modules are read from the firmware tables): run  sudo device-ops oat drift"); return 3; }
      let accepted: readonly Record<string, unknown>[] = [];
      try { accepted = querySql(join(paths.var, "ledger.db"), "select kind, component_id, detail from oat_components where phase='accepted' and run_id=(select max(run_id) from oat_components where phase='accepted')"); } catch { /* no ledger */ }
      if (accepted.length === 0) { console.log("no accepted parts list yet: it is recorded when a test run ends in a reuse verdict"); return 1; }
      const now = await snapshot();
      const acc = accepted.map((r) => ({ kind: String(r["kind"]), id: String(r["component_id"]), detail: String(r["detail"]) }));
      const missing = vanished(acc, now), added = vanished(now, acc);
      for (const p of missing) console.log(`MISSING  ${p.kind} ${p.detail || p.id}`);
      for (const p of added) console.log(`NEW      ${p.kind} ${p.detail || p.id}`);
      console.log(missing.length + added.length === 0 ? "no drift: the parts match the accepted list" : `${missing.length} missing, ${added.length} new since acceptance`);
      return missing.length + added.length === 0 ? 0 : 1;
    }
    case "logs": {   // the collector, osquery and this program's own messages, from the journal
      const p = Bun.spawn(["journalctl", ...logsArgs(cmd.follow)], { stdout: "inherit", stderr: "inherit" });
      return p.exited;
    }
    default: return assertNever(cmd, "Command");
  }
};

if (import.meta.main) process.env["PATH"] = withSystemPath(process.env["PATH"]);   // cron and systemd start with a short PATH (023-FR-001)
if (import.meta.main) process.exit(await main(process.argv.slice(2)));
