/** `device-ops oat test`: memory, CPU and disk read tests with heat protection, live progress, telemetry and crash-safe state. Never writes to a disk. */
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bytes, celsius, newRunId, seconds, type RunId } from "../core/brand.ts";
import { type Paths } from "../core/paths.ts";
import { collectDisks, collectInventory } from "../collect/inventory.ts";
import { subjectFor } from "../mail/subject.ts";
import { hostname } from "node:os";
import { readSmart } from "../collect/smart.ts";
import type { Finding, CpuResult, DiskEvidence, DiskIdentity, Evidence, MemoryResult, Outcome, SurfaceResult, ThermalSummary } from "../domain/types.ts";
import { evaluate } from "../evaluate/verdict.ts";
import { makeTelemetry, type Telemetry } from "../otel/emit.ts";
import { parseMailConf, type MailConfig } from "../mail/mail.ts";
import { deliver, pending } from "../mail/outbox.ts";
import { liveAddresses } from "../mail/compose.ts";
import { freezeAll, killAll, resumeAll, startJob, type Job } from "../run/proc.ts";
import { profileFor, type Depth, type Profile } from "../run/profile.ts";
import { openLedger } from "../ledger/ledger.ts";
import { snapshot, snapshotWithErrors, toRows, vanished, type Part } from "../osq/components.ts";
import { saveState, writeAtomic, type Step } from "../run/state.ts";
import { averageLevel, capAfterCrash, startGov, stepGov, type Gov, type Level } from "../thermal/governor.ts";
import { boostOff, boostRestore } from "../thermal/boost.ts";
import { defaultTiming, initial, limitsFromTjmax, step as thermalStep, type State as ThermalState } from "../thermal/policy.ts";
import { cpuSensors, cpuTjmax, driveSensors, hottest, throttleCount } from "../thermal/sensors.ts";
import { endTick, mmss, sayAsk, sayBad, sayOk, step as banner, tick } from "../ui/screen.ts";
import { classifyFioError, diskSampleJobs, heatCurve, judgeCurve, plateaued, proven, type TempSample } from "../run/fast.ts";
import { knownHeatCurves } from "../../model/heat-baselines.ts";
import { renderReport } from "./render.ts";
import { kernelHealth } from "./interrogate.ts";
import { assessRemote, gatherRemote } from "../collect/remote.ts";
import { querySql } from "../ledger/ledger.ts";

export interface TestOptions { readonly depth: Depth; readonly telemetryEndpoint: string; readonly tjmax: number | null; readonly email: boolean; readonly note?: (subject: string, body: string) => Promise<void>; readonly tickMs?: number; readonly profile?: Profile; readonly fullLoad?: boolean; readonly maxLevel?: Level }
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const now = (): string => new Date().toISOString();

/** Heat management: a load governor eases the load off in steps (100/75/50/25 % of the time under load) before anything is paused, and raises it again when
 *  the machine cools. Pause and stop (policy.ts) stay as last resorts. Everything it does is written to thermal.json for `device-ops oat top` and the emails. */
export interface HeatOptions { readonly stateDir: string; readonly fullLoad: boolean; readonly maxLevel: Level; readonly onEase: (subject: string, body: string) => void }
class Watchdog {
  private ts: ThermalState = initial;
  private gov: Gov;
  private peak = 0; private peakSensor = "none"; private driveMax = 0; private stopped = false;
  private readonly levelSecs: Record<Level, number> = { 25: 0, 50: 0, 75: 0, 100: 0 };
  private minLevel: Level = 100; private simulated = false; private noSensor = false; private boostIsOff = false; private easedMailed = false;
  readonly samples: TempSample[] = []; private t0 = Date.now();
  private tempNow = 0; private lastDir: "up" | "down" | "none" = "none";
  readonly cap: Level;
  aborted = false;
  readonly limits; readonly tj;
  private readonly t: Telemetry;
  private readonly onAbort: () => void;
  private readonly note: (m: string) => void;
  private readonly h: HeatOptions;
  constructor(cpuModel: string, tjmaxSetting: number | null, t: Telemetry, onAbort: () => void, note: (m: string) => void, h: HeatOptions) {
    this.t = t; this.onAbort = onAbort; this.note = note; this.h = h;
    this.tj = cpuTjmax(tjmaxSetting, cpuSensors(), cpuModel);
    this.limits = limitsFromTjmax(this.tj.tjmax);
    // a machine that lost power during the last burn starts lower: one step under the level that was active
    const prev = (() => { try { return JSON.parse(readFileSync(join(h.stateDir, "thermal.json"), "utf8")) as { level?: number; running?: boolean }; } catch { return null; } })();
    const crashCap: Level = prev !== null && prev.running === true && typeof prev.level === "number" ? capAfterCrash(prev.level) : 100;
    this.cap = (Math.min(crashCap, h.maxLevel) as Level);
    this.gov = startGov(this.cap, 25);
    boostRestore(join(h.stateDir, "boost.orig"));   // undo anything an earlier crashed run left behind
  }
  get level(): Level { return this.gov.level; }
  get softCeiling(): number { return Number(this.limits.tjmax) - 20; }
  private publish(state: string): void {
    try { writeAtomic(join(this.h.stateDir, "thermal.json"), JSON.stringify({ running: !this.stopped, state, level: this.gov.level, cap: this.cap, tempC: this.tempNow > 0 ? this.tempNow : null, soft: this.softCeiling, tjmax: Number(this.limits.tjmax), boostOff: this.boostIsOff, simulated: this.simulated, noSensor: this.noSensor, avgLevel: averageLevel(this.levelSecs), eased: this.gov.eased, at: now() })); } catch { /* never stops a run */ }
  }
  start(): Promise<void> {
    const cs = cpuSensors(), ds = driveSensors();
    const advice = "Check: dust in the fan and vents, the fan spinning, the heatsink seated with fresh thermal paste, airflow around the machine.";
    const duty = async (): Promise<void> => {   // 4-second cycle in 1-second slots: at 50 % the load runs 2 s and rests 2 s
      let slot = 0; let running = true;
      while (!this.stopped) {
        const want = this.ts.phase === "running" && this.gov.level / 25 > slot % 4;
        if (this.ts.phase === "running" && want !== running) { if (want) resumeAll(); else freezeAll(); running = want; }
        if (this.ts.phase !== "running") running = this.ts.phase === "paused" ? false : running;
        slot++; await sleep(1000);
      }
    };
    const loop = async (): Promise<void> => {
      let n = 0;
      while (!this.stopped) {
        const c = hottest(cs), d = hottest(ds);
        const fake = (() => { try { const v = Number(readFileSync(join(this.h.stateDir, "simtemp"), "utf8").trim()); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; } })();
        this.simulated = fake !== null;
        const cpu = fake !== null ? celsius(fake) : (c?.value ?? celsius(0));
        this.tempNow = cpu; this.last = cpu;
        if (cpu > 0 && this.ts.phase === "running" && this.gov.level === this.cap) this.samples.push({ atSec: (Date.now() - this.t0) / 1000, c: Number(cpu) });
        this.noSensor = cpu <= 0;
        if (cpu > this.peak) { this.peak = cpu; this.peakSensor = fake !== null ? "SIMULATED" : (c?.sensor ?? "none"); }
        if ((d?.value ?? 0) > this.driveMax) this.driveMax = d?.value ?? 0;
        const o = thermalStep(this.ts, { cpu, drive: d?.value ?? null, driveLimit: celsius(70) }, this.limits, defaultTiming, 2);
        this.ts = o.state;
        if (this.ts.phase === "running") {
          if (this.noSensor) { if (this.gov.level !== (this.h.fullLoad ? this.cap : Math.min(50, this.cap))) this.gov = { ...this.gov, level: this.h.fullLoad ? this.cap : (Math.min(50, this.cap) as Level) }; }   // no sensor: a fixed moderate load, full only on request
          else {
            const g = stepGov(this.gov, cpu, this.softCeiling, 2); this.gov = g.state;
            if (g.action.tag === "set") {
              const down = g.action.why !== "ramp-up"; this.lastDir = down ? "down" : "up";
              void this.t.log(down ? "WARN" : "INFO", `load ${down ? "eased off" : "raised"} to ${g.action.level}% (${g.action.why}), CPU ${cpu} C`, { level: g.action.level });
              if (down) { this.note(g.action.why === "rising-fast" ? `EASING OFF: CPU ${cpu} C and rising fast, close to the comfort limit (${this.softCeiling} C). Load now ${g.action.level}% of full.` : `EASING OFF: CPU ${cpu} C is above the comfort limit (${this.softCeiling} C). Load now ${g.action.level}% of full.`); if (!this.easedMailed) { this.easedMailed = true; this.h.onEase("EASING OFF", `The CPU reached ${cpu} C (comfort limit ${this.softCeiling} C, chip limit ${this.limits.tjmax} C, or it was rising fast towards it), so the test is running at ${g.action.level}% of full load instead of stopping. It rises again when the machine cools.\n\n${advice}`); } }
            }
          }
          if (this.gov.level < this.minLevel) this.minLevel = this.gov.level;
          this.levelSecs[this.gov.level] += 2;
          const wantOff = this.gov.level <= 50 && !this.noSensor;
          if (wantOff && !this.boostIsOff) this.boostIsOff = boostOff(join(this.h.stateDir, "boost.orig"));
          else if (!wantOff && this.boostIsOff) { boostRestore(join(this.h.stateDir, "boost.orig")); this.boostIsOff = false; }
        }
        if (n++ % 5 === 0) { void this.t.gauge("cpu.temperature", cpu, { sensor: this.peakSensor }, "Cel"); void this.t.gauge("load.level", this.gov.level, {}, "%"); void this.t.gauge("load.cap", this.cap, {}, "%"); void this.t.gauge("turbo.off", this.boostIsOff ? 1 : 0, {}, "1"); { const th = throttleCount(); if (th !== null) void this.t.gauge("cpu.throttle.events", th, {}, "{events}"); } void this.t.gauge("mail.waiting", pending(this.h.stateDir).length, {}, "{messages}"); if (d !== null) void this.t.gauge("disk.temperature.max", d.value, {}, "Cel"); }
        this.publish(this.ts.phase === "paused" ? "paused" : this.ts.phase === "aborted" ? "stopped" : this.noSensor ? "no-sensor" : this.gov.level < this.cap && this.lastDir === "down" ? "easing" : this.gov.level < this.cap ? "ramping" : "full");
        switch (o.action.tag) {
          case "pause": freezeAll(); this.note(`TOO HOT: ${o.action.by === "cpu" ? `the CPU is at ${cpu} C even at ${this.gov.level}% load` : `a drive is at ${d?.value} C`}. Tests are paused until it cools.`); void this.t.log("WARN", "tests paused for heat", { cpu }); this.h.onEase("PAUSED FOR HEAT", `The CPU is still at ${cpu} C at ${this.gov.level}% load, so the test is paused until it cools.\n\n${advice}`); break;
          case "resume": this.gov = { ...this.gov, level: 25, sinceChange: 0, hotSecs: 0 }; resumeAll(); this.note(`cooled to ${cpu} C: tests resumed at 25% load`); break;
          case "abort": this.aborted = true; killAll(); this.onAbort(); this.note(`STOPPED: ${o.action.why}. Tests ended to protect the machine.`); void this.t.log("ERROR", "stopped for heat", { cpu }); break;
          case "none": break;
        }
        await sleep(2000);
      }
    };
    return Promise.all([loop(), duty()]).then(() => undefined);
  }
  stop(): void { this.stopped = true; resumeAll(); boostRestore(join(this.h.stateDir, "boost.orig")); this.boostIsOff = false; this.publish("finished"); }
  get paused(): boolean { return this.ts.phase === "paused"; }
  get current(): { readonly peak: number; readonly limit: number } { return { peak: this.peak, limit: this.limits.pause }; }
  steady(): boolean { return plateaued(this.samples); }
  last = 0;   // latest CPU reading (0 = no sensor)
  summary(): ThermalSummary {
    return { tjmax: this.limits.tjmax, tjmaxSource: this.tj.source, pauseLimit: this.limits.pause, abortLimit: this.limits.abort, peak: celsius(this.peak), peakSensor: this.peakSensor, pauses: this.ts.pauses, aborted: this.aborted, driveMax: this.driveMax > 0 ? celsius(this.driveMax) : null, driveLimit: celsius(70), throttleEvents: this.aborted ? null : throttleCount(),
      load: { avgLevel: averageLevel(this.levelSecs), minLevel: this.minLevel, eased: this.gov.eased, cap: this.cap, noSensor: this.noSensor, simulated: this.simulated, fullRequested: this.h.fullLoad, softCeiling: this.softCeiling } };
  }
}

/** Cheap proof that hardware is still there: block devices plus PCI functions. Read every 10 s for the flight recorder. */
const liveDeviceCount = (): number => {
  try {
    const fixed = readdirSync("/sys/block").filter((n) => {
      if (/^(loop|ram|zram|fd|sr|nbd)/.test(n)) return false;
      try { if (readFileSync(`/sys/block/${n}/removable`, "utf8").trim() === "1") return false; if (readlinkSync(`/sys/block/${n}`).includes("/usb")) return false; } catch { /* keep it */ }
      return true;
    });
    return fixed.length * 1000 + readdirSync("/sys/bus/pci/devices").length;   // only fixed hardware: pulling a stick must not look like a failure
  } catch { return 0; }
};
const memAvailMiB = (): number => { try { return Math.floor(Number(/MemAvailable:\s+(\d+)/.exec(readFileSync("/proc/meminfo", "utf8"))?.[1] ?? 0) / 1024); } catch { return 0; } };

interface FioRead { readonly bytesRead: number; readonly errors: number; readonly errno: number }
const parseFio = (text: string): FioRead | null => {
  try {
    const j = JSON.parse(text.slice(text.indexOf("{"))) as { jobs?: { error?: number; total_err?: number; read?: { io_bytes?: number } }[] };
    const job = j.jobs?.[0]; if (job === undefined) return null;
    const errno = job.error ?? job.total_err ?? 0;
    return { bytesRead: job.read?.io_bytes ?? 0, errors: errno !== 0 ? 1 : 0, errno };
  } catch { return null; }
};

/** The last non-empty line of a log, for a failure message ("" when there is none). */
const tailOf = (path: string): string => { try { const l = readFileSync(path, "utf8").trimEnd().split("\n").at(-1) ?? ""; return l === "" ? "" : ` (${l.slice(0, 160)})`; } catch { return ""; } };

/** Installed machines only: one that cannot be managed over the network fails triage. */
const remoteFindings = async (paths: Paths): Promise<readonly Finding[]> => {
  if (!existsSync(join(paths.etc, "installed"))) return [];
  let sent = false;
  try { sent = Number(querySql(join(paths.var, "ledger.db"), "select count(*) as n from oat_emails where status='sent'")[0]?.["n"] ?? 0) > 0; } catch { /* no ledger */ }
  if (existsSync(join(paths.var, "mail.last-sent"))) sent = true;   // the outbox records its last accepted mail
  return assessRemote(await gatherRemote(sent));
};

export const runTests = async (paths: Paths, o: TestOptions): Promise<{ readonly runId: RunId; readonly text: string; readonly verdict: string; readonly heat: string | null }> => {
  const prof: Profile = o.profile ?? profileFor(o.depth);
  // one test run at a time: an SSH `device-ops oat test` must not overlap the first-boot run
  const lock = join(paths.var, "test.lock"); mkdirSync(paths.var, { recursive: true });
  const bootId = (() => { try { return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(); } catch { return "noboot"; } })();
  try {
    const [lockBoot, lockPid] = readFileSync(lock, "utf8").trim().split(" ");
    const pid = Number(lockPid);
    // a lock from an earlier boot is stale whatever its pid (pids repeat across boots); within this boot the pid must be a live device-ops
    if (lockBoot === bootId && pid > 0 && pid !== process.pid && (() => { try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("device-ops"); } catch { return false; } })()) throw new Error(`another test run is already in progress (pid ${pid}); watch it with: device-ops oat status`);
  } catch (e: unknown) { if (e instanceof Error && e.message.startsWith("another")) throw e; }
  writeFileSync(lock, `${bootId} ${process.pid}`);
  const runId = newRunId();
  const dir = join(paths.runs, runId); mkdirSync(dir, { recursive: true });
  const logs = join(dir, "logs"); mkdirSync(logs, { recursive: true });
  const statePath = join(dir, "state.json");
  let curStep: Step = "inventory"; let stepSince = now();
  let finishedFlag = false;
  const beat = (): void => { if (finishedFlag) return; try { saveState(statePath, { tag: "running", runId, step: curStep, since: stepSince, heartbeat: now() }); } catch { /* a full disk must not stop the tests */ } };
  const setStep = (s: Step): void => { curStep = s; stepSince = now(); beat(); };
  const hb = setInterval(beat, 10_000);   // proof of life every 10 s: a crash report names the real last moment
  const tick1 = o.tickMs ?? 1000;

  setStep("inventory");
  banner(1, 6, "Looking at the machine", "Takes a few seconds. Nothing for you to do.");
  const inventory = await collectInventory();
  const t = makeTelemetry({ endpoint: o.telemetryEndpoint, spoolPath: join(paths.otel, "spool.jsonl"), machineId: inventory.machineId, runId });
  const mailCfg: MailConfig | null = await (async () => { try { const c = parseMailConf(await Bun.file(paths.mailConf).text()); return c.tag === "ok" ? c.value : null; } catch { return null; } })();
  const mail = async (subject: string, body: string): Promise<void> => {
    if (o.note !== undefined) { if (!subject.startsWith("DONE")) await o.note(subject, body); return; }
    if (!o.email || /^(START|MIDDLE):/.test(subject)) return;   // a manual or weekly run sends the verdict and any heat alerts, not a mail per step
    const label = subject.startsWith("DONE: ") ? subject.slice(6).replaceAll("-", " ").toUpperCase() : subject;
    const subj = subjectFor(label, hostname(), []);
    const d = await deliver(paths.var, mailCfg, subj, body, () => undefined, 0, 30_000, { ephemeral: !subject.startsWith("DONE"), data: { runId: String(runId), depth: o.depth }, expand: (x) => x.replace("{ip}", liveAddresses()[0] ?? "no network") });
    const say = d === "sent" ? "sent" : d === "no-mail-config" ? "NOT sent: no usable mail.conf in ~/.config/device-ops (kept in the outbox)" : d === "rejected" ? "REJECTED by the mail service" : "queued: the mail service is unreachable, it will be retried";
    await t.log(d === "sent" ? "INFO" : "WARN", `email ${label}: ${say}`);
    if (subject.startsWith("DONE")) { endTick(); (d === "sent" ? sayOk : sayAsk)(`email: ${say}`); }
  };

  const ledger = (() => { try { return openLedger(join(paths.var, "ledger.db")); } catch { return null; } })();   // the ledger must never stop a run
  ledger?.startRun(runId, o.depth, String(inventory.machineId));
  let partsBefore: readonly Part[] = []; const gone: Part[] = [];
  const wdBox: { w: Watchdog | null } = { w: null };
  const flightTimer = setInterval(() => { try { ledger?.flight({ at: now(), runId, step: curStep, load1: Number(readFileSync("/proc/loadavg", "utf8").split(" ")[0]), cpuC: (wdBox.w?.last ?? 0) > 0 ? wdBox.w?.last ?? null : null, memFreeMiB: memAvailMiB(), devices: liveDeviceCount() }); } catch { /* ignore */ } }, 10_000);
  return t.span("test", { "device.oat.depth": o.depth }, async () => {
    await t.log("INFO", "test run started", { depth: o.depth, cpu: inventory.cpu.model });
    await mail("START: test run", `device-ops oat test (${o.depth}) started ${now()}\n${inventory.system.manufacturer} ${inventory.system.product}, ${inventory.cpu.model}, ${inventory.memory.totalMiB} MiB RAM`);

    setStep("smart-before");
    banner(2, 6, "Checking the health of each disk", "Takes about a minute.");
    const ids = await collectDisks();
    const smartBefore = new Map<string, Awaited<ReturnType<typeof readSmart>>>();
    for (const d of ids) smartBefore.set(d.name, await t.span("disk.smart", { disk: d.name, when: "before" }, () => readSmart(d.path)));

    { const sn = await snapshotWithErrors(); partsBefore = sn.parts; for (const e of sn.errors) { sayAsk(`osquery: ${e}`); await t.log("WARN", `osquery query failed: ${e}`); } }
     ledger?.addComponents(toRows(runId, "before", partsBefore));
    banner(3, 6, "Testing memory, processor and disks", `This is the long part. The burn-in alone takes about ${Math.round(prof.burnSecs / 60)} min; it pauses by itself if the machine gets too hot.`);
    // heat mails are rate-limited: one per 20 minutes, the next one says how many were held back (4X4 BOX 2026-12-21: 16 mails in 20 minutes)
    let lastHeatMail = 0; let heldBack = 0;
    const heatMail = (subj: string, body: string): void => {
      const nowMs = Date.now();
      if (lastHeatMail !== 0 && nowMs - lastHeatMail < 20 * 60_000) { heldBack++; return; }
      lastHeatMail = nowMs;
      void mail(subj, heldBack > 0 ? `${body}\n\n(${heldBack} similar heat messages in the last 20 minutes were not emailed; they are in the log and the report.)` : body); heldBack = 0;
    };
    const wd = new Watchdog(inventory.cpu.model, o.tjmax, t, () => undefined, (m) => { endTick(); sayBad(m); heatMail("HEAT", m); }, { stateDir: paths.var, fullLoad: o.fullLoad === true, maxLevel: o.maxLevel ?? 100, onEase: (subj, body) => { heatMail(subj, body); } });
    wdBox.w = wd;
    const wdDone = wd.start();
    const started = Date.now();

    // ---- memory ----
    setStep("memory");
    const memJob = async (): Promise<Outcome<MemoryResult>> => {
      const avail = memAvailMiB(); const mb = Math.max(64, Math.min(Math.floor(avail * prof.memPercent / 100), avail - 700));
      const n = Math.min(4, Math.max(1, inventory.cpu.threads)); const per = Math.max(16, Math.floor(mb / (mb < 512 ? 1 : n)));
      // @satisfies 022-FR-004
      const procs = Array.from({ length: mb < 512 ? 1 : n }, (_, i) => startJob("memtester", "memtester", [`${per}M`, String(prof.memPasses)], join(logs, `memtester-${i}.log`), prof.memMaxSecs * 1000));
      const t0 = Date.now(); const codes = await Promise.all(procs.map((p) => p.exited));
      const secs = seconds((Date.now() - t0) / 1000);
      if (wd.aborted) return { tag: "aborted", why: "overheated" };
      // memtester exit 1 = could not allocate/lock memory, 124/137/143 = killed (time limit, out of memory): not evidence of a bad DIMM
      // time box reached (exit 124) with no process reporting an error: the covered part passed; say so instead of calling it "not run"
      if (codes.every((c) => c === 0 || c === 124) && codes.some((c) => c === 124)) { void t.log("WARN", `memory test stopped at its time limit (${Math.round(prof.memMaxSecs / 60)} min) without finding errors; not every pass was completed`); return { tag: "passed", data: { testedMiB: per * procs.length, passes: 0, seconds: secs } }; }
      if (codes.some((c) => [1, 124, 127, 137, 143].includes(c)) && !codes.some((c) => c !== 0 && ![1, 124, 127, 137, 143].includes(c))) return { tag: "not-run", why: `memtester could not run to completion (exit ${codes.join(",")}): see logs/memtester-*.log` };
      const bad = codes.filter((c) => c !== 0).length;
      const data: MemoryResult = { testedMiB: per * procs.length, passes: prof.memPasses, seconds: secs };
      return bad === 0 ? { tag: "passed", data } : { tag: "failed", data, why: `${bad} of ${procs.length} memtester processes reported errors` };
    };

    // ---- disk read scans (concurrent) ----
    const diskScans = ids.map((d) => (async (): Promise<readonly [DiskIdentity, Outcome<SurfaceResult>]> => {
      if (d.sizeBytes < 1024 ** 3) return [d, { tag: "not-run", why: "disk is under 1 GiB, too small to test" }] as const;
      const fastP = prof.fast;
      if (fastP !== null) {   // @satisfies 022-FR-003
        const sm = smartBefore.get(d.name); const skip = sm !== undefined && proven(sm);
        const plan = { edgePercent: fastP.edgePercent, randomRegions: skip ? Math.floor(fastP.randomRegions / 3) : fastP.randomRegions, regionMiB: fastP.regionMiB };
        let total = 0; let errs = 0; let k = 0;
        for (const args of diskSampleJobs(d.path, d.sizeBytes, plan)) {
          const out = join(logs, `fio-${d.name}-${k}.json`);
          const job = startJob("fio", "fio", [...args, `--runtime=${prof.diskMaxSecs}`, `--output=${out}`], join(logs, `fio-${d.name}-${k}.log`), (prof.diskMaxSecs + 300) * 1000);
          if ((await job.exited) === 124) return [d, { tag: "failed", data: { writtenBytes: bytes(0), verifiedBytes: bytes(0), errorJobs: 1, sampled: true }, why: "the disk stopped answering (read did not finish in time)" }] as const;
          if (wd.aborted) return [d, { tag: "aborted", why: "overheated" }] as const;
          const fl = (() => { try { return readFileSync(join(logs, `fio-${d.name}-${k}.log`), "utf8"); } catch { return ""; } })();
          if (/failed opening|Operation not permitted|No such file/.test(fl)) return [d, { tag: "not-run", why: "the disk could not be opened for reading (permissions)" }] as const;
          const r = parseFio((() => { try { return readFileSync(out, "utf8"); } catch { return ""; } })());
          if (r === null) return [d, { tag: "not-run", why: "fio produced no result" }] as const;
          const cls = classifyFioError(r.errno);
          if (cls.tag === "not-a-disk-fault") return [d, { tag: "not-run", why: `the read request was refused (error ${cls.errno}), which is not a disk fault` }] as const;
          total += r.bytesRead; errs += r.errors; k++;
        }
        const data: SurfaceResult = { writtenBytes: bytes(0), verifiedBytes: bytes(total), errorJobs: errs, sampled: true };
        return [d, errs === 0 ? { tag: "passed", data } : { tag: "failed", data, why: "read errors" }] as const;
      }
      const size = prof.diskSampleGiB === null ? d.sizeBytes : Math.min(d.sizeBytes, prof.diskSampleGiB * 1024 ** 3);
      const out = join(logs, `fio-${d.name}.json`);
      const job = startJob("fio", "fio", ["--name=scan", `--filename=${d.path}`, "--rw=read", "--bs=1M", "--readonly", "--direct=1", `--size=${size}`, `--runtime=${prof.diskMaxSecs}`, "--output-format=json", `--output=${out}`], join(logs, `fio-${d.name}.log`), (prof.diskMaxSecs + 300) * 1000);
      if ((await job.exited) === 124) return [d, { tag: "failed", data: { writtenBytes: bytes(0), verifiedBytes: bytes(0), errorJobs: 1, sampled: true }, why: "the disk stopped answering (read did not finish in time)" }] as const;
      if (wd.aborted) return [d, { tag: "aborted", why: "overheated" }] as const;
      const fioLog = await Bun.file(join(logs, `fio-${d.name}.log`)).text().catch(() => "");
      if (/failed opening|Operation not permitted|No such file/.test(fioLog)) return [d, { tag: "not-run", why: "the disk could not be opened for reading (permissions)" }] as const;
      const r = parseFio(await Bun.file(out).text().catch(() => ""));
      if (r === null) return [d, { tag: "not-run", why: "fio produced no result" }] as const;
      const data: SurfaceResult = { writtenBytes: bytes(0), verifiedBytes: bytes(r.bytesRead), errorJobs: r.errors, sampled: r.bytesRead < d.sizeBytes };
      return [d, r.errors === 0 ? { tag: "passed", data } : { tag: "failed", data, why: "read errors" }] as const;
    })());

    // ---- CPU burn until time is up and disks are done ----
    const cpuJob = async (memDone: Promise<unknown>, disksDone: Promise<unknown>): Promise<Outcome<CpuResult>> => {
      // @satisfies 022-FR-002
      if (prof.fast === null) await memDone;
      setStep("cpu");
      let memDoneFlag = false; void disksDone.then(() => { memDoneFlag = true; });
      const t0 = Date.now(); let failed = false; let failWhy = ""; let missingTool = false; let chunk = 0;
      const fastP = prof.fast;
      const stillNeeded = (): boolean => {
        const el = Date.now() - t0;
        if (fastP === null) return el < prof.burnSecs * 1000 || !memDoneFlag;
        if (el >= fastP.maxSecs * 1000) return false;                                   // @satisfies 022-FR-001
        return el < fastP.minSecs * 1000 || !(wd.steady() && memDoneFlag);              // stop on first proof: temperature settled and the other tests are done
      };
      while (!wd.aborted && stillNeeded()) {
        const secs = fastP !== null ? 30 : Math.max(30, Math.min(300, prof.burnSecs - Math.floor((Date.now() - t0) / 1000)));
        const vm = Math.max(64, Math.floor(memAvailMiB() * 0.4));
        const jobs: Job[] = [startJob("stress-ng", "stress-ng", ["--cpu", "0", "--cpu-method", "matrixprod", "--cache", "2", "--timeout", `${secs}s`, "--verify", "--metrics-brief", "--temp-path", logs], join(logs, `stress-ng-${chunk}.log`), (secs + 120) * 1000)];
        if (Bun.which("stressapptest") !== null) jobs.push(startJob("stressapptest", "stressapptest", ["-s", String(secs), "-M", String(vm), "-m", String(inventory.cpu.threads), "-W"], join(logs, `stressapptest-${chunk}.log`)));
        const codes = await Promise.all(jobs.map((j) => j.exited));
        if (!wd.aborted && codes[0] === 127) missingTool = true;   // stress-ng could not start: not a verdict on the CPU
        else if (!wd.aborted && codes.some((c) => c !== 0 && c !== 127)) { failed = true; failWhy = jobs.map((j, i) => `${j.name} exit ${String(codes[i])}${tailOf(join(logs, j.name === "stress-ng" ? `stress-ng-${chunk}.log` : `stressapptest-${chunk}.log`))}`).join("; "); }
        chunk++;
      }
      const secs = seconds((Date.now() - t0) / 1000);
      if (wd.aborted) return { tag: "aborted", why: "overheated" };
      if (missingTool) return { tag: "not-run", why: "stress-ng could not be started (not installed or not found)" };
      const data: CpuResult = { seconds: secs, peakCpu: celsius(wd.current.peak), minMHz: null, throttleEvents: throttleCount() };
      return failed ? { tag: "failed", data, why: `stress run exited with an error: ${failWhy}` } : { tag: "passed", data };
    };

    // ---- progress screen: one updating line every second, a block every 20 s ----
    let finished = false;
    const screen = (async () => {
      let i = 0;
      while (!finished) {
        const el = Math.floor((Date.now() - started) / 1000);
        tick(`working: ${mmss(el)} so far${wd.paused ? "  (PAUSED: too hot, waiting to cool)" : ""}. ${Number(wd.current.peak) > 0 ? `CPU peak ${wd.current.peak} C` : "no temperature sensor"}. Nothing for you to do. `);
        if (i > 0 && i % 20 === 0) { await t.log("INFO", `${mmss(el)} elapsed; cpu peak ${wd.current.peak} C; load ${readFileSync("/proc/loadavg", "utf8").split(" ")[0]}`); await t.gauge("run.elapsed", el, {}, "s"); }
        if (i > 0 && i % 180 === 0) { try { gone.push(...vanished(partsBefore, await snapshot())); } catch { /* a failed snapshot is not a verdict */ } }   // hardware that drops out mid-run
        i++; await sleep(tick1);
      }
      endTick();
    })();

    const memP = memJob();
    const disksP = Promise.all(diskScans);
    const cpuP = cpuJob(memP, disksP);
    const [memory, scans, cpu] = await Promise.all([memP, disksP, cpuP]);
    wd.stop(); await wdDone; finished = true; await screen;
    await t.log("INFO", "tests finished", { aborted: wd.aborted });
    await mail("MIDDLE: tests finished", `Memory: ${memory.tag}. Burn-in: ${cpu.tag}. Disks scanned: ${scans.length}.`);

    const partsAfter = await snapshot(); ledger?.addComponents(toRows(runId, "after", partsAfter));
    const missing = [...vanished(partsBefore, partsAfter), ...gone.filter((g) => !partsAfter.some((p) => p.kind === g.kind && p.id === g.id))];
    setStep("smart-after");
    banner(4, 6, "Checking the disks again", "Nearly there.");
    const disks: DiskEvidence[] = [];
    for (const [d, surface] of scans) disks.push({ identity: d, smart: await readSmart(d.path), surface, eraseMethod: null });
    for (const d of ids) if (!disks.some((x) => x.identity.name === d.name)) disks.push({ identity: d, smart: smartBefore.get(d.name) ?? { tag: "unavailable", why: "not read" }, surface: { tag: "not-run", why: "installer stick is not tested" }, eraseMethod: null });

    setStep("verdict");
    banner(5, 6, "Working out the verdict");
    const curve = heatCurve(wd.samples);
    const curveFindings: Finding[] = [];
    if (curve !== null) {   // @satisfies 022-FR-005
      const j = judgeCurve(curve, knownHeatCurves(inventory.cpu.model));
      await t.log(j.tag === "outlier" ? "WARN" : "INFO", `heat curve: rise ${curve.risePerMinFirst3.toFixed(1)} C/min, plateau ${curve.plateauC.toFixed(0)} C, ${j.tag}${j.tag === "outlier" ? `: ${j.why}` : ""}`);
      try { writeAtomic(join(paths.var, "heat-curve.json"), JSON.stringify({ cpu: inventory.cpu.model, ...curve, judgement: j, at: now() })); } catch { /* evidence only */ }
      if (j.tag === "outlier") curveFindings.push({ severity: "warn", code: "heat-outlier", message: `Heats differently from known-good machines of this model: ${j.why}. Check fan, dust, thermal paste.`, subject: { tag: "machine" } });
    }
    const evidence: Evidence = { runId, scope: "full", inventory, disks, memory, cpu, thermal: wd.summary(), kernel: await kernelHealth(), remote: [...(await remoteFindings(paths)), ...curveFindings], vanished: [...new Map(missing.map((m) => [`${m.kind}|${m.id}`, m])).values()] };
    const report = evaluate(evidence);
    const text = renderReport(report);
    setStep("report");
    banner(6, 6, "Saving the report");
    await Bun.write(join(dir, "report.json"), JSON.stringify(report, null, 2));
    await Bun.write(join(dir, "report.txt"), `${text}\n`);
    for (const f of [...report.machineFindings, ...report.disks.flatMap((d) => d.findings)]) ledger?.addFinding({ runId, severity: f.severity, code: f.code, subject: f.subject.tag === "disk" ? f.subject.name : "machine", message: f.message, traceId: t.traceId });
    ledger?.finishRun(runId, report.verdict.tag);
    if (report.verdict.tag.startsWith("reuse")) ledger?.addComponents(toRows(runId, "accepted", partsAfter));   // the accepted parts list that `device-ops oat drift` compares against
    if (prof.fast !== null && (report.verdict.tag === "reuse-with-caution" || curveFindings.length > 0)) { try { writeAtomic(join(paths.var, "soak.pending"), `${now()} ${report.verdict.tag}`); } catch { /* optional */ } }   // @satisfies 022-FR-006
    finishedFlag = true;
    saveState(statePath, { tag: "finished", runId, at: now(), verdict: report.verdict.tag });
    await mail(`DONE: ${report.verdict.tag}`, text);
    console.log(text);
    switch (report.verdict.tag) {
      case "reuse": sayOk("DONE. RESULT: GOOD, this machine is fine to reuse."); break;
      case "retire": sayBad("DONE. RESULT: BAD, this machine failed. Do not reuse it."); break;
      case "retest-cooling": sayBad("DONE. RESULT: STOPPED FOR HEAT. Fix cooling (fans, dust, paste) and test again."); break;
      default: sayAsk(`DONE. RESULT: ${report.verdict.tag.replaceAll("-", " ").toUpperCase()}. Read the notes above.`);
    }
    const L = evidence.thermal?.load;
    const heat = L === undefined || evidence.thermal === null ? null : L.simulated ? "SIMULATED temperature" : L.noSensor && !L.fullRequested ? "fixed moderate load, no sensor" : L.eased && L.avgLevel < 75 ? `passed at ${L.avgLevel}% load, cooling weak` : null;
    return { runId, text, verdict: report.verdict.tag, heat };
  }).finally(() => { clearInterval(hb); clearInterval(flightTimer); try { ledger?.close(); } catch { /* ignore */ } try { rmSync(lock, { force: true }); } catch { /* ignore */ } });
};

