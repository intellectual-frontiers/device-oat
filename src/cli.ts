#!/usr/bin/env bun
/** device-oat: device/hardware operational acceptance test controller. */
import { VERSION } from "./version.ts";
import { expectations } from "../model/expected.ts";
import { hostname } from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { loginWatch } from "./commands/loginwatch.ts";
import { opsCommand } from "./commands/ops.ts";
import { sudoersText } from "./update/sudoers.ts";
import { readAdoption } from "./update/selfupdate.ts";
import { aptUpgradeCommand, binaryFingerprint, selfUpdateCommand, selfcheckCommand } from "./commands/updatecmd.ts";
import { guardedRun, resolveTool, TOOLS, withSystemPath } from "./commands/guard.ts";
import { realHost } from "./live/host.ts";
import { describe, differences, readLive } from "./live/reader.ts";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { loadState } from "./run/state.ts";
import { acceptanceVm } from "./commands/acceptance-vm.ts";
import { liveAddresses, normaliseBody } from "./mail/compose.ts";
import { runTop } from "./ui/top/run.ts";
import { pending } from "./mail/outbox.ts";
import { join, resolve } from "node:path";
import { loadConfig } from "./core/config.ts";
import { factAttributes, readFirmwareFacts, renderFacts } from "./collect/firmware-facts.ts";
import { overlayYaml } from "./otel/forward.ts";
import { assertNever } from "./core/result.ts";
import { defaultPaths } from "./core/paths.ts";
import { interrogate } from "./commands/interrogate.ts";
import { parseMailConf, send } from "./mail/mail.ts";
import { runTests } from "./commands/test.ts";
import { applyNormalBoot } from "./commands/normalboot.ts";
import { isReuseVerdict, releaseMachine, writeBanner } from "./commands/firstboot.ts";
import { firmware } from "./commands/firmware.ts";
import { otelBrowser } from "./commands/otel.ts";
import { wipeDisks } from "./commands/wipe-disks.ts";
import { wipeTest } from "./commands/wipe-test.ts";
import { RULES } from "./evaluate/rules.ts";
import { querySql } from "./ledger/ledger.ts";
import { snapshot, vanished } from "./osq/components.ts";
import { logsArgs } from "./commands/logs.ts";
import { firstboot } from "./commands/firstboot.ts";
import { deliver } from "./mail/outbox.ts";
import { collectDisks } from "./collect/inventory.ts";
import { partitionArgs, planInstall, type Existing } from "./install/plan.ts";
import { comply, evidenceReport } from "./compliance/run.ts";
import { forensicsMain } from "./forensics/main.ts";
import { firstReal, suggestHostname } from "./install/hostname.ts";

export type Command =
  | { readonly tag: "interrogate"; readonly email: boolean }
  | { readonly tag: "test"; readonly depth: "fast" | "quick" | "moderate" | "standard" | "thorough"; readonly full: boolean }
  | { readonly tag: "simtemp"; readonly value: string }
  | { readonly tag: "wipe-disks" }
  | { readonly tag: "wipe-test"; readonly disk: string; readonly confirmSerial: string | null }
  | { readonly tag: "status"; readonly json: boolean }
  | { readonly tag: "bundle" }
  | { readonly tag: "acceptance-vm"; readonly json: boolean; readonly systemFaults: boolean; readonly force: boolean }
  | { readonly tag: "weekly" }
  | { readonly tag: "soak"; readonly now: boolean }
  | { readonly tag: "self-update"; readonly mode: "check" | "now" | "auto" }
  | { readonly tag: "apt-upgrade" }
  | { readonly tag: "sudoers" }
  | { readonly tag: "login-watch" }
  | { readonly tag: "install" }
  | { readonly tag: "banner" }
  | { readonly tag: "logins" }
  | { readonly tag: "ops"; readonly verb: string }
  | { readonly tag: "selfcheck" }
  | { readonly tag: "tools"; readonly cron: boolean }
  | { readonly tag: "release" }
  | { readonly tag: "retest" }
  | { readonly tag: "verdict-sim"; readonly label: string }
  | { readonly tag: "otel" }
  | { readonly tag: "firmware"; readonly sub: "check" | "ensure"; readonly flash: boolean }
  | { readonly tag: "otel-config" }
  | { readonly tag: "top"; readonly once: boolean; readonly kiosk: boolean; readonly ascii: boolean }
  | { readonly tag: "logs"; readonly follow: boolean }
  | { readonly tag: "firstboot" }
  | { readonly tag: "plan-install" }
  | { readonly tag: "firmware-facts" }
  | { readonly tag: "comply" }
  | { readonly tag: "evidence" }
  | { readonly tag: "forensics"; readonly sub: string }
  | { readonly tag: "suggest-name"; readonly index: number }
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
    case "wipe-disks": return { tag: "wipe-disks" };
    case "wipe-test": return { tag: "wipe-test", disk: rest[0] ?? "", confirmSerial: flag("--confirm") };
    case "status": return { tag: "status", json: rest.includes("--json") };
    case "bundle": return { tag: "bundle" };
    case "acceptance-vm": return { tag: "acceptance-vm", json: rest.includes("--json"), systemFaults: !rest.includes("--no-system-faults"), force: rest.includes("--force") };
    case "weekly": return { tag: "weekly" };
    case "soak": return { tag: "soak", now: rest.includes("--now") };
    case "self-update": return { tag: "self-update", mode: rest.includes("--now") ? "now" : rest.includes("--auto") ? "auto" : "check" };
    case "apt-upgrade": return { tag: "apt-upgrade" };
    case "sudoers": return { tag: "sudoers" };
    case "login-watch": return { tag: "login-watch" };
    case "install": return { tag: "install" };
    case "banner": return { tag: "banner" };
    case "logins": return { tag: "logins" };
    case "ops": return { tag: "ops", verb: rest[0] ?? "" };
    case "selfcheck": return { tag: "selfcheck" };
    case "tools": return { tag: "tools", cron: rest.includes("--cron") };
    case "release": return { tag: "release" };
    case "retest": return { tag: "retest" };
    case "verdict-sim": return { tag: "verdict-sim", label: rest.join(" ") || "REUSE" };
    case "otel": return { tag: "otel" };
    case "firmware": return { tag: "firmware", sub: rest[0] === "ensure" ? "ensure" : "check", flash: rest.includes("--flash") };
    case "otel-config": return { tag: "otel-config" };
    case "top": return { tag: "top", once: rest.includes("--once"), kiosk: rest.includes("--kiosk"), ascii: rest.includes("--ascii") };
    case "plan-install": return { tag: "plan-install" };
    case "firmware-facts": return { tag: "firmware-facts" };
    case "comply": return { tag: "comply" };
    case "evidence": return { tag: "evidence" };
    case "forensics": return { tag: "forensics", sub: rest[0] ?? "check" };
    case "suggest-name": return { tag: "suggest-name", index: Number(rest[0] ?? "1") || 1 };
    case "sql": return { tag: "sql", query: rest.join(" ") };
    case "drift": return { tag: "drift" };
    case "live": return { tag: "live" };
    case "rules": return { tag: "rules", runId: rest[0] ?? null };
    case "notify": return { tag: "notify", subject: rest[0] ?? "(no subject)", body: normaliseBody(rest[1] ?? "") };
    case "logs": return { tag: "logs", follow: rest.includes("-f") };
    case "firstboot": return { tag: "firstboot" };
    case "report": return { tag: "report", runId: rest[0] ?? null };
    case "paths": return { tag: "paths" };
    default: return { tag: "unknown", given: cmd };
  }
};

const HELP = `device-oat: device/hardware operational acceptance test controller

  device-oat interrogate [--no-email]   read-only inventory and health check; safe on a machine in service
  device-oat test [--depth fast|quick|moderate|standard|thorough] [--load full]   memory, CPU and disk read tests with heat protection
  device-oat wipe-disks                 from the stick only (boot entry WIPE): erase EVERY internal disk completely, typed ERASE, certificate + email
  device-oat wipe-test <disk> --confirm <serial>      destructive wipe and surface test of a non-system disk (in progress)
  device-oat simtemp <C|off>            TEST ONLY: simulate a CPU temperature to exercise the heat governor
  device-oat acceptance-vm [--json]     FAST functional check of the software on a VM (not a hardware verdict; refuses on physical machines)
  device-oat firmware check|ensure [--flash]  firmware behind? check reads only; ensure installs through safety gates or emails how (spec 011)
  device-oat otel                       browse this machine's telemetry (traces, metrics, logs) in a terminal UI (otel-tui)
  device-oat release | retest           release: boot like a normal machine from now on (done by itself after a REUSE verdict); retest: forget the verdict and test again
  device-oat self-update [--check|--now|--auto]   pull the latest release (sha256 checked against the published digest), self-check, roll back on trouble; --auto only acts on an adopted box
  device-oat apt-upgrade                Debian package upgrade (no removals), says if a reboot is needed
  device-oat soak                       the long second-tier test, run at night by cron after a fast test left a marginal machine (does nothing otherwise)
  device-oat weekly                     the moderate read-only check that cron runs every week and emails
  device-oat top [--once] [--ascii]     live full-screen view (console and SSH); q quits, the test is never affected
  device-oat status [--json]            the latest run, in brief (JSON for scripts and AI assistants)
  device-oat bundle                     tar.gz of reports, logs, ledger, journal, metrics on stdout
  device-oat logs [-f]                  messages from the controller and collector (live with -f)
  device-oat sql "<select ...>"         query the ledger (runs, findings, components, emails, flight) as JSON
  device-oat rules [run-id]             verdict rules as SQL: rows appear only for what is wrong, each with its rerunnable query
  device-oat drift                      compare the parts now with the accepted parts list
  device-oat live                       compare this machine with what the records say it is (read-only, never fixes)
  device-oat report [run-id]            print a saved report
  device-oat paths                      where configuration, code and state live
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

export const main = async (argv: readonly string[]): Promise<number> => {
  const cmd = parseArgs(argv);
  const paths = defaultPaths();
  if ((cmd.tag === "status" || cmd.tag === "report" || cmd.tag === "logs") && existsSync(paths.var)) { try { readdirSync(paths.var); } catch { console.error("device-oat: cannot read /var/device-oat as this user. Use: sudo device-oat " + cmd.tag + "  (or join the adm group)"); return 3; } }
  switch (cmd.tag) {
    case "help": console.log(HELP); return 0;
    case "version": console.log(`device-oat ${VERSION}`); return 0;
    case "unknown": console.error(`unknown command: ${cmd.given}\n\n${HELP}`); return 2;
    case "paths": console.log(JSON.stringify(paths, null, 2)); return 0;
    case "interrogate": {
      const res = await interrogate(paths, { telemetryEndpoint: "http://127.0.0.1:4318", tjmax: null });
      console.log(res.text);
      if (cmd.email && existsSync(paths.mailConf)) {
        const cfg = parseMailConf(await Bun.file(paths.mailConf).text());
        if (cfg.tag === "ok") { const s = await send(cfg.value, `interrogation ${res.runId}`, res.text); console.log(s.tag === "ok" ? s.value : `email failed: ${s.error.why}`); }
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
      return firmware(cmd.sub, cfg.firmwareAutoUpdate, async (subject, body) => { await Bun.spawn([process.argv[0] ?? "device-oat", "notify", subject, body], { stdout: "inherit", stderr: "inherit" }).exited; }, cmd.flash);
    }
    case "suggest-name": {   // used by the installer: physical hardware + index, e.g. asrock4x4-4800u-01 (spec 013)
      const rd = (f: string): string => { try { return readFileSync(`/sys/class/dmi/id/${f}`, "utf8").trim(); } catch { return ""; } };
      let cpu = ""; try { cpu = /model name\s*:\s*(.+)/.exec(readFileSync("/proc/cpuinfo", "utf8"))?.[1] ?? ""; } catch { /* none */ }
      console.log(suggestHostname({ vendor: firstReal(rd("sys_vendor"), rd("board_vendor"), rd("chassis_vendor"), rd("bios_vendor")), product: rd("product_name"), board: rd("board_name"), cpu }, cmd.index));
      return 0;
    }
    case "forensics": return forensicsMain(cmd.sub);
    case "comply": {
      if (process.getuid?.() !== 0) { console.error("run as root (it reads /etc/shadow and sshd settings): sudo device-oat comply"); return 1; }
      const r = await comply();
      console.log(`compliance run ${r.runId}: ${r.pass} pass, ${r.fail} fail, ${r.unknown} unknown; ${r.snapshotQueries} osquery snapshots`);
      for (const x of r.results.filter((y) => y.result !== "pass")) console.log(`  ${x.result.toUpperCase()} ${x.check.id}: ${x.check.title} -> ${x.check.remediation}`);
      return 0;
    }
    case "evidence": console.log(evidenceReport()); return 0;
    case "firmware-facts": console.log(renderFacts(readFirmwareFacts())); return 0;
    case "otel": return otelBrowser(paths);
    // @satisfies 012-R5
    case "release": { releaseMachine(paths.var); const ch = await applyNormalBoot(); console.log(`released: this machine now starts like a normal Debian machine (boot messages, login prompt with host name and address, ssh, weekly check); the device-oat screen is off${ch.length > 0 ? `\nchanged: ${ch.join("; ")}` : ""}`); return 0; }
    case "verdict-sim": {   // TEST ONLY: store a final verdict as if the tests had finished, so the finished-boot path (release, normal login, no re-test) can be tried in a VM
      const label = `${cmd.label} (SIMULATED)`;
      writeFileSync(join(paths.var, "acceptance.done"), label); writeFileSync(join(paths.var, "final.txt"), `${label}\n\nSimulated verdict: no tests were run.\n`);
      if (isReuseVerdict(label)) releaseMachine(paths.var);
      console.log(`stored verdict: ${label}. Restart (sudo reboot): ${isReuseVerdict(label) ? "a normal login prompt and banner" : "the finished screen"} must appear and no test may start.`);
      return 0;
    }
    case "retest": {   // forget the verdict and let the next start (or this command) run the whole acceptance again
      for (const f of ["acceptance.done", "started.done", "attempts", "final.txt", "released", "phase"]) { try { rmSync(join(paths.var, f), { force: true }); } catch { /* absent */ } }
      try { rmSync("/etc/issue.d/20-device-oat.issue", { force: true }); } catch { /* absent */ }
      Bun.spawnSync(["systemctl", "start", "device-oat-top.service"]);
      console.log("verdict cleared. Restart the machine (sudo reboot): the tests run again from the beginning and a new verdict mail follows.");
      return 0;
    }
    case "self-update": return selfUpdateCommand(paths, cmd.mode);
    case "apt-upgrade": return aptUpgradeCommand(paths);
    case "login-watch": return loginWatch(paths);
    case "banner": {   // run once before the login prompt: the banner is written once, with the real address, so the prompt is drawn once
      if (!existsSync(join(paths.var, "released"))) return 0;
      let address = liveAddresses()[0] ?? null;
      for (let i = 0; i < 20 && address === null; i++) { await new Promise((r) => setTimeout(r, 1000)); address = liveAddresses()[0] ?? null; }
      writeBanner(paths.var, address); return 0;
    }
    case "install": {   // @satisfies 024-FR-019
      if (process.getuid?.() !== 0) { console.error("run as root: sudo ./device-oat-<version>-linux-x64 install"); return 1; }
      for (const d of [join(paths.opt, "bin"), paths.var, paths.runs, paths.otel, paths.reports]) mkdirSync(d, { recursive: true });
      mkdirSync(paths.etc, { recursive: true, mode: 0o750 });
      const dest = join(paths.opt, "bin/device-oat"); if (resolve(process.execPath) !== resolve(dest)) { copyFileSync(process.execPath, `${dest}.new`); chmodSync(`${dest}.new`, 0o755); renameSync(`${dest}.new`, dest); }
      try { rmSync("/usr/local/bin/device-oat", { force: true }); symlinkSync(dest, "/usr/local/bin/device-oat"); } catch { /* no /usr/local/bin here */ }
      console.log(`installed ${VERSION} to ${dest}. Updates later: sudo device-oat self-update --now (only from the public release, checked against its published sha256).`); return 0;
    }
    case "logins": { try { console.log(readFileSync(join(paths.var, "logins.log"), "utf8").trim().split("\n").slice(-40).join("\n")); } catch { console.log("no login events seen yet (the login-watch service writes them as they happen)"); } return 0; }
    case "sudoers": process.stdout.write(sudoersText()); return 0;
    case "ops": return opsCommand(paths, cmd.verb,
      async () => { spawn(process.execPath, ["soak", "--now"], { detached: true, stdio: "ignore" }).unref(); console.log("the soak was started in the background; its verdict comes by mail"); return 0; },
      () => main(["release"]));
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
    case "weekly": {   // run by cron/anacron: a moderate, read-only check that emails its report; never powers off, never overlaps a run, waits until the first acceptance is finished
      if (!existsSync(join(paths.var, "acceptance.done"))) { console.log("weekly: the first acceptance run is not finished; nothing to do"); return 0; }
      const id = latestRun(paths.runs); const st = id === null ? null : loadState(join(paths.runs, id, "state.json"));
      if (st !== null && st.tag === "running" && Date.now() - Date.parse(st.heartbeat) < 120_000) { console.log("weekly: a run is active; skipping"); return 0; }
      return guardedRun(paths, "weekly check", null, async () => { const r = await runTests(paths, { depth: "moderate", telemetryEndpoint: "http://127.0.0.1:4318", tjmax: null, email: true, maxLevel: 75 }); return r.verdict === "retire" ? 1 : 0; });
    }
    case "simtemp": {   // TEST ONLY: pretend the CPU is this hot (any run that used it says SIMULATED in its report and mail)
      const f = join(paths.var, "simtemp");
      if (cmd.value === "off") { try { rmSync(f, { force: true }); } catch { /* none */ } console.log("simulated temperature off"); return 0; }
      if (!Number.isFinite(Number(cmd.value))) { console.error("usage: device-oat simtemp <celsius|off>"); return 2; }
      writeFileSync(f, cmd.value); console.log(`simulated CPU temperature ${cmd.value} C (TEST ONLY; reports will say SIMULATED)`); return 0;
    }
    case "top": return runTop({ once: cmd.once, kiosk: cmd.kiosk, ascii: cmd.ascii, view: "main" });
    case "acceptance-vm": return acceptanceVm(paths, { json: cmd.json, systemFaults: cmd.systemFaults, force: cmd.force, clock: 4 });
    case "bundle": {   // everything an investigator needs, streamed as a tar.gz on stdout; no secrets (mail.conf lives in /etc and is never included)
      const r = Bun.spawnSync(["sh", "-c", 'd=$(mktemp -d) && journalctl -b --no-pager > "$d/journal-this-boot.txt" 2>&1; journalctl -b -1 --no-pager > "$d/journal-previous-boot.txt" 2>&1; journalctl -k -b --no-pager > "$d/kernel-log.txt" 2>&1; hostname -I > "$d/addresses.txt"; curl -s --max-time 5 http://127.0.0.1:9464/metrics > "$d/metrics-now.txt" 2>&1; cp -a /var/lib/fcr-forensics "$d/forensics" 2>/dev/null; mkdir -p "$d/job-logs"; for f in $(find "$0" -name "*.log" -path "*logs*" 2>/dev/null); do tr "\\r\\b" "\\n\\n" < "$f" | grep -v "^ *$" | tail -c 20000 > "$d/job-logs/$(echo "$f" | tr "/" "_")" 2>/dev/null; done; tar -czf - --exclude=outbox --exclude="*/logs/*.log" -C "$0" . -C "$d" . 2>"$d/tar.err"; rc=$?; [ -s "$d/tar.err" ] && { echo "bundle: some files could not be read, so they are missing from the bundle:" >&2; cat "$d/tar.err" >&2; }; rm -rf "$d"; exit $rc', paths.var], { stdout: "inherit", stderr: "inherit" });
      return r.exitCode ?? 1;
    }
    case "status": {
      const sh = (c: string): string => { const r = Bun.spawnSync(["sh", "-c", c]); return r.stdout.toString().trim(); };
      const id = latestRun(paths.runs);
      const read = (f: string): string => { try { return readFileSync(join(paths.var, f), "utf8").trim(); } catch { return ""; } };
      if (cmd.json) {
        const st = id === null ? null : loadState(join(paths.runs, id, "state.json"));
        console.log(JSON.stringify({ host: sh("hostname"), addresses: sh("hostname -I").split(" ").filter((a) => a !== ""), uptime: sh("uptime -p"), finished: existsSync(join(paths.var, "acceptance.done")), verdict: read("acceptance.done") || null, attempt: Number(read("attempts") || "0"), run: id, state: st, services: { collector: sh("systemctl is-active device-oat-otelcol"), ssh: sh("systemctl is-active ssh") }, unsentEmails: pending(paths.var).length, at: new Date().toISOString() }));
        return 0;
      }
      const adopt = readAdoption(paths);
      const lines = [
        `machine     ${sh("hostname")}   ${sh("uptime -p")}`,
        `software    device-oat ${VERSION}, binary sha256 ${binaryFingerprint(paths).slice(0, 16)}...; ${adopt === null ? "not adopted (never updates itself)" : `adopted as ${adopt.mode} from ${adopt.source}`}`,   // @satisfies 024-FR-018
        `addresses   ${sh("hostname -I") || "none (no network)"}`,
        `acceptance  ${existsSync(join(paths.var, "acceptance.done")) ? `FINISHED: ${read("acceptance.done")}` : `not finished, attempt ${read("attempts") || "0"} of 3`}`,
        `run         ${id === null ? "none yet" : `${id}: ${stateLine(join(paths.runs, id, "state.json"))}`}`,
        `temperature ${sh("sensors 2>/dev/null | grep -Ei 'Package id 0|Tctl|Core 0' | head -2 | tr -s ' ' | paste -sd,") || "no sensor"}`,
        `services    firstboot=${sh("systemctl is-active device-oat-firstboot")}  collector=${sh("systemctl is-active device-oat-otelcol")}  ssh=${sh("systemctl is-active ssh")}`,
        `email       ${existsSync(paths.mailConf) ? "mail.conf present" : "NO mail.conf (key removed or never installed)"}; waiting to send: ${pending(paths.var).length}`,
        `final       ${existsSync(join(paths.var, "final.txt")) ? "saved: run device-oat report" : "not yet"}`,
        `screen      ${sh("tail -c 600 /var/device-oat/firstboot.log 2>/dev/null | tr '\\r' '\\n' | sed 's/\\x1b\\[[0-9;?]*[A-Za-z]//g' | tail -1")}`,
      ];
      console.log(lines.join("\n")); return 0;
    }
    case "test": { const r = await runTests(paths, { depth: cmd.depth, telemetryEndpoint: "http://127.0.0.1:4318", tjmax: null, email: true, fullLoad: cmd.full }); return r.verdict === "retire" ? 1 : 0; }
    case "wipe-disks": {   // only from the stick (live system): a running installed system never wipes its own disks
      if (!readFileSync("/proc/cmdline", "utf8").includes("boot=live") || existsSync("/etc/device-oat/installed")) { console.log("wipe-disks only runs from the device-oat stick (boot entry WIPE), never from an installed system"); return 2; }
      const code = await wipeDisks(paths, async (subject, body) => { await Bun.spawn([process.argv[0] ?? "device-oat", "notify", `${subject}`, body], { stdout: "inherit", stderr: "inherit" }).exited; });
      await Bun.sleep(30_000); Bun.spawnSync(["systemctl", "poweroff"]); return code;
    }
    case "wipe-test": return wipeTest(paths, cmd.disk, cmd.confirmSerial, "standard");
    case "firstboot": return firstboot(paths, "http://127.0.0.1:4318");
    case "notify": {
      const mail = await Bun.file(paths.mailConf).text().then((t) => { const c = parseMailConf(t); return c.tag === "ok" ? c.value : null; }).catch(() => null);
      const sent = await deliver(paths.var, mail, cmd.subject, cmd.body, (() => { let last = ""; return (m: string): void => { const calm = m.startsWith("email not sent (will retry)") ? `email "${cmd.subject}" is waiting for the mail service; it keeps trying in the background (nothing for you to do)` : m; const k = calm.replace(/\d+/g, "#"); if (k !== last) { console.log(calm); last = k; } }; })(), 600_000);
      return sent === "sent" ? 0 : 1;
    }
    case "sql": {
      try { console.log(JSON.stringify(querySql(join(paths.var, "ledger.db"), cmd.query), null, 2)); return 0; } catch (e: unknown) { console.error(existsSync(join(paths.var, "ledger.db")) ? `device-oat sql: ${e instanceof Error ? e.message : String(e)}` : "device-oat sql: no ledger yet (it is created by the first test run)"); return 2; }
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
        else { bad += rule.severity === "fail" ? 1 : 0; console.log(`${rule.severity.toUpperCase().padEnd(6)} ${rule.name}: ${rule.why}\n       rerun: device-oat sql "${rule.sql(runId)}"\n${rows.map((r) => `       ${JSON.stringify(r)}`).join("\n")}`); }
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
      if (process.getuid?.() !== 0) { console.error("device-oat drift needs root (memory modules are read from the firmware tables): run  sudo device-oat drift"); return 3; }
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
    case "plan-install": {
      const disks = await collectDisks();
      const inspect = (d: { path: string }): Existing => {
        const r = Bun.spawnSync(["lsblk", "-J", "-o", "NAME,FSTYPE,LABEL,PTTYPE", d.path]);
        if (r.exitCode !== 0) return "foreign";                      // cannot tell: assume it holds something
        type N = { fstype?: string | null; label?: string | null; pttype?: string | null; children?: N[] };
        const all = (n: N): N[] => [n, ...(n.children ?? []).flatMap(all)];
        const nodes = ((JSON.parse(r.stdout.toString()) as { blockdevices: N[] }).blockdevices).flatMap(all);
        if (nodes.some((n) => n.label === "oat-root")) return "device-oat";
        return nodes.some((n) => (n.fstype ?? "") !== "" || (n.pttype ?? "") !== "") ? "foreign" : "none";
      };
      const plan = planInstall(disks, inspect);
      console.log(JSON.stringify(plan.tag === "install" ? { ...plan, sgdisk: partitionArgs(plan.disk.path, plan) } : plan));
      return 0;
    }
    case "logs": {
      // the test's own progress lives in firstboot.log (the run prints there), the collector and osquery in the journal: show the test log first, then the services
      const fb = join(paths.var, "firstboot.log");
      if (existsSync(fb)) {
        console.log("=== test log (last 200 lines of firstboot.log) ===");
        if (cmd.follow) { const t = Bun.spawn(["tail", "-n", "50", "-F", fb], { stdout: "inherit", stderr: "inherit" }); return t.exited; }
        const t = Bun.spawnSync(["tail", "-n", "200", fb]); process.stdout.write(t.stdout.toString().replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\r/g, ""));
        console.log("\n=== services (collector, osquery) ===");
      }
      const p = Bun.spawn(["journalctl", ...logsArgs(cmd.follow)], { stdout: "inherit", stderr: "inherit" });
      return p.exited;
    }
    default: return assertNever(cmd, "Command");
  }
};

if (import.meta.main) process.env["PATH"] = withSystemPath(process.env["PATH"]);   // cron and systemd start with a short PATH (023-FR-001)
if (import.meta.main) process.exit(await main(process.argv.slice(2)));
