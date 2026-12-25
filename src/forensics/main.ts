/**
 * Forensic logging on a Linux machine, run by Bun as root: `check` (default) or `apply` set it up; `heartbeat`, `boot` and `stop` are what the units run;
 * `shell` is the one command the reader's account may run over SSH; `status` prints the last verdicts.
 *
 * @module
 */
import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { hostname, release } from "node:os";
import { $ } from "bun";
import { bootLine, heartbeat, lastBeat, tail, zoneTempC } from "./records.ts";
import { run, steps } from "./steps.ts";
import { join } from "node:path";
import { defaultPaths } from "../core/paths.ts";
import { isReaderCommand, paths, readerCommands } from "./units.ts";
import { alarming, explain, judge, type Verdict } from "./verdict.ts";
import { sendNotice } from "../commands/notice.ts";

const read = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");
const bootId = (): string => read("/proc/sys/kernel/random/boot_id").trim();
const resource = () => ({ host: hostname(), bootId: bootId() });
const now = (): number => Date.now() / 1000;
const beats = `${paths.state}/heartbeat.jsonl`;
const ledger = `${paths.state}/ledger.jsonl`;

/** Appends a line and flushes it to the disk, so that it survives the power going. */
const append = (file: string, line: string): void => {
  mkdirSync(paths.state, { recursive: true });
  appendFileSync(file, `${line}\n`);
  const fd = openSync(file, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
};

const temps = (): readonly number[] => {
  const out: number[] = [];
  for (const z of existsSync("/sys/class/thermal") ? readdirSync("/sys/class/thermal").filter((n) => n.startsWith("thermal_zone")) : []) {
    let v = Number.NaN;
    try { v = Number(read(`/sys/class/thermal/${z}/temp`)); } catch { continue; }   // a zone such as a Wi-Fi card can refuse to be read (ENODATA): skip it
    const c = zoneTempC(v); if (c !== null) out.push(c);
  }
  return out;
};
const memAvail = (): number => Number(read("/proc/meminfo").match(/^MemAvailable:\s+(\d+)/m)?.[1] ?? 0);

const doHeartbeat = (): void => {
  const [l1, l5] = read("/proc/loadavg").split(" ").map(Number);
  append(beats, heartbeat(resource(), { load1: l1 ?? 0, load5: l5 ?? 0, tempsC: temps(), memAvailKb: memAvail(), uptimeS: Number(read("/proc/uptime").split(" ")[0] ?? 0) }, now()));
  const lines = read(beats).split("\n");
  if (lines.length > 24000) { writeFileSync(`${beats}.new`, `${lines.slice(-20000).join("\n")}`); renameSync(`${beats}.new`, beats); }
};

/** A quick look for the mail after a boot nobody commanded: the last beats, what the kernel and the journal said last, the disks' own verdict. Every part is allowed to be empty. */
const triage = async (v: Verdict): Promise<string> => {
  const sh = async (cmd: string): Promise<string> => (await $`timeout 20 sh -c ${cmd}`.nothrow().quiet()).text().trim();
  const parts: [string, string][] = [
    ["last heartbeats before the stop", tail(read(beats), 3).map((l) => l.replace(/^.*"attributes":/, "")).join("\n")],
    ["previous boot, last warnings and errors", await sh("journalctl -b -1 -p warning -n 12 --no-pager -o short-monotonic 2>&1 | cut -c1-200")],
    ["this boot, kernel errors", await sh("journalctl -b 0 -k -p err -n 8 --no-pager 2>&1 | cut -c1-200")],
    ["file systems that needed recovery", await sh("journalctl -b 0 -k --no-pager 2>&1 | grep -i 'recovery\\|orphan\\|journal.*replay\\|dirty' | head -4 | cut -c1-200")],
    ["disk health", await sh("for d in /dev/nvme?n1 /dev/sd?; do [ -b $d ] && printf '%s: ' $d && (smartctl -H $d 2>/dev/null | grep -i 'overall\\|result' || echo 'no verdict'); done")],
    ["what the drive itself counted (an unsafe shutdown is a power cut the drive saw)", await sh("for d in /dev/nvme?; do [ -c $d ] && printf '%s: ' $d && smartctl -a $d 2>/dev/null | grep -i 'unsafe shutdowns\\|power cycles\\|power on hours' | sed 's/  */ /g' | tr '\\n' ';'; echo; done; for d in /dev/sd?; do [ -b $d ] && printf '%s: ' $d && smartctl -A $d 2>/dev/null | grep -i 'power_off_retract\\|power-off\\|power_cycle' | awk '{print $2\"=\"$NF}' | tr '\\n' ';'; echo; done")],
    ["hardware error log (machine checks, memory, PCIe)", await sh("command -v ras-mc-ctl >/dev/null && ras-mc-ctl --summary 2>&1 | grep -v '^$' | head -6")],
    ["power and thermal hints", `${v.kind === "unclean-idle" ? "quiet machine at the stop: look at the power supply, the mains and the cable first" : v.kind === "unclean-busy" ? "busy or hot at the stop: look at cooling and the load" : "the kernel left a panic record"}`],
  ];
  return parts.filter(([, t]) => t !== "").map(([h, t]) => `== ${h} ==\n${t}`).join("\n");
};

const doBoot = async (): Promise<void> => {
  const stopFile = `${paths.state}/clean-stop`;
  const pstoreDir = "/sys/fs/pstore";
  const pstore = existsSync(pstoreDir) && readdirSync(pstoreDir).length > 0;
  if (pstore) {
    const to = `${paths.state}/pstore/${Math.floor(now())}`;
    mkdirSync(to, { recursive: true });
    for (const f of readdirSync(pstoreDir)) { writeFileSync(`${to}/${f}`, readFileSync(`${pstoreDir}/${f}`)); rmSync(`${pstoreDir}/${f}`, { force: true }); }
  }
  const stop = existsSync(stopFile) ? read(stopFile).trim() : undefined;
  const last = read(beats).trimEnd().split("\n").at(-1);
  const verdict = judge({ cleanStop: stop, lastBeat: lastBeat(last), pstore });
  append(ledger, bootLine(resource(), verdict, release(), read("/proc/cmdline").trim(), now()));
  // every start says so to the fleet; after a stop nobody commanded it carries a quick triage (queued first, so a relay that is down loses nothing)
  const unclean = alarming(verdict);
  const found = unclean ? await triage(verdict) : "";
  const body = `The machine started. The previous boot: ${explain(verdict)}.${found === "" ? "" : `\n\nQuick triage:\n${found}`}`;
  await sendNotice(defaultPaths(), unclean ? "POWER-CYCLE-STARTUP UNCLEAN" : "POWER-CYCLE-STARTUP", body, { powerCycle: { event: "startup", previousBoot: verdict.kind, reason: explain(verdict), triage: found } }).catch(() => undefined);
  rmSync(stopFile, { force: true });
};

const doStop = async (): Promise<void> => {
  const jobs = (await $`systemctl list-jobs`.nothrow().quiet()).text();
  const kind = /reboot/.test(jobs) ? "reboot" : /poweroff/.test(jobs) ? "poweroff" : "shutdown";
  mkdirSync(paths.state, { recursive: true });
  writeFileSync(`${paths.state}/clean-stop`, `commanded ${kind} at ${new Date().toISOString()}\n`);
  // the stop is seen as a reboot or a power-off; the mail is queued at once and goes when it can
  await sendNotice(defaultPaths(), kind === "reboot" ? "POWER-CYCLE-REBOOT" : "POWER-CYCLE-SHUTDOWN", `The machine is going down: a commanded ${kind}.`, { powerCycle: { event: kind === "reboot" ? "reboot" : "shutdown", commanded: kind } }).catch(() => undefined);
  await $`sync`.nothrow().quiet();
};

/** What the reader's account is given, and nothing else. */
const doShell = async (): Promise<number> => {
  const asked = process.env["SSH_ORIGINAL_COMMAND"] ?? "";
  if (!isReaderCommand(asked)) { console.log(`allowed: ${readerCommands.join(" ")}`); return 2; }
  const text = (s: string): void => void process.stdout.write(s.endsWith("\n") ? s : `${s}\n`);
  switch (asked) {
    case "status": text(`== boot ledger ==\n${tail(read(ledger), 10).join("\n")}\n== last heartbeats ==\n${tail(read(beats), 5).join("\n")}`); break;
    case "ledger": text(tail(read(ledger), 200).join("\n")); break;
    case "beats": text(tail(read(beats), 360).join("\n")); break;
    case "osq": text(tail(read(join(defaultPaths().var, "osquery/osqueryd.snapshots.log")), 20).join("\n")); break;
    case "journal": text((await $`journalctl -b -1 -n 500 --no-pager -o json`.nothrow().quiet()).text()); break;
    case "bundle": process.stdout.write(new Uint8Array((await $`tar -C ${paths.state} -czf - --exclude=otel-state .`.nothrow().quiet()).arrayBuffer())); break;
  }
  return 0;
};

/** `device-ops oat forensics <check|apply|heartbeat|boot|stop|status|ledger|beats>`; returns the exit code. */
export const forensicsMain = async (command: string): Promise<number> => {
  switch (command) {
    case "check": case "apply":
      if (command === "apply" && process.getuid?.() !== 0) { console.error("run as root"); return 1; }
      return run(steps(), command === "apply", console.log);
    case "heartbeat": doHeartbeat(); return 0;
    case "boot": await doBoot(); return 0;
    case "stop": await doStop(); return 0;
    case "status": case "ledger": case "beats": process.env["SSH_ORIGINAL_COMMAND"] = command; return doShell();
    default: console.error(`unknown forensics command ${command}: check apply heartbeat boot stop status ledger beats`); return 1;
  }
};
