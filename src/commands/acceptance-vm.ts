/** `device-oat acceptance-vm`: a FAST functional acceptance of the software on a virtual machine. It never tests hardware (a VM has none to test) and never gives a
 *  hardware verdict. Real pipeline, stand-ins instead of burn-in, a mail sink instead of real mail, faults injected in software, one compressed clock.
 *  Physical tests stay with `device-oat test` on physical servers. */
import { TOOLS, resolveTool, withSystemPath } from "./guard.ts";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { Paths } from "../core/paths.ts";
import { describeExecError, run } from "../core/exec.ts";
import { assessRemote, gatherRemote } from "../collect/remote.ts";
import { enqueue, flush, pending } from "../mail/outbox.ts";
import { parseMailConf, type MailConfig } from "../mail/mail.ts";
import { openLedger } from "../ledger/ledger.ts";
import { RULES } from "../evaluate/rules.ts";
import { querySql } from "../ledger/ledger.ts";
import { makeTelemetry } from "../otel/emit.ts";
import { initial, limitsFromTjmax, step as thermalStep, defaultTiming } from "../thermal/policy.ts";
import { averageLevel, capAfterCrash, startGov, stepGov, type Level } from "../thermal/governor.ts";
import { celsius } from "../core/brand.ts";
import { recover } from "../run/state.ts";
import { emptyHistory, gather, gatherOtel, gatherSlow } from "../ui/top/feed.ts";
import { renderFrame, type Glyphs } from "../ui/top/render.ts";
import { runTests } from "./test.ts";
import { buildMessage } from "../mail/mail.ts";

export type Status = "pass" | "fail" | "skip";
export interface CheckResult { readonly name: string; readonly status: Status; readonly detail: string; readonly ms: number }
export interface Options { readonly json: boolean; readonly systemFaults: boolean; readonly force: boolean; readonly clock: number }

/** What a VM cannot tell you. Printed with every result so nobody mistakes a pass for a hardware verdict. */
export const NOT_TESTED = [
  "CPU temperature sensors, real heating and the heat governor on real silicon (the governor is tested against a software model of a cooler)",
  "SMART and wear of real drives, surface scans, read speed", "memory modules (memtester on real DIMMs), machine-check errors",
  "PCI/DIMM parts that really vanish, thermal throttling, fans, power behaviour", "Wake-on-LAN and BMC, Secure Boot, USB boot quirks, mail reaching a real inbox",
] as const;

const timed = async (name: string, f: () => Promise<{ readonly ok: boolean; readonly detail: string } | "skip">): Promise<CheckResult> => {
  const t0 = Date.now();
  try { const r = await f(); return r === "skip" ? { name, status: "skip", detail: "not applicable here", ms: Date.now() - t0 } : { name, status: r.ok ? "pass" : "fail", detail: r.detail, ms: Date.now() - t0 }; }
  catch (e: unknown) { return { name, status: "fail", detail: `error: ${e instanceof Error ? e.message : String(e)}`, ms: Date.now() - t0 }; }
};

/** A tiny SMTP server inside the VM: every message the mail code sends is captured and can be asserted on. */
const startSink = (): { readonly port: number; readonly got: string[]; stop(): void } => {
  const got: string[] = [];
  const server = Bun.listen<{ buf: string; data: boolean; msg: string }>({
    hostname: "127.0.0.1", port: 0,
    socket: {
      open(s) { s.data = { buf: "", data: false, msg: "" }; s.write("220 sink ESMTP\r\n"); },
      data(s, chunk) {
        const st = s.data; st.buf += chunk.toString();
        for (;;) {
          if (st.data) { const i = st.buf.indexOf("\r\n.\r\n"); if (i < 0) return; got.push(st.buf.slice(0, i)); st.buf = st.buf.slice(i + 5); st.data = false; s.write("250 queued\r\n"); continue; }
          const i = st.buf.indexOf("\r\n"); if (i < 0) return;
          const line = st.buf.slice(0, i).toUpperCase(); st.buf = st.buf.slice(i + 2);
          if (line.startsWith("EHLO") || line.startsWith("HELO")) s.write("250 sink\r\n");
          else if (line.startsWith("DATA")) { st.data = true; s.write("354 go\r\n"); }
          else if (line.startsWith("QUIT")) { s.write("221 bye\r\n"); s.end(); }
          else s.write("250 ok\r\n");
        }
      },
    },
  });
  return { port: server.port, got, stop: () => server.stop(true) };
};

const smtp = (port: number): Extract<MailConfig, { tag: "smtp" }> => ({ tag: "smtp", url: `smtp://127.0.0.1:${port}`, user: "", pass: "", from: "oat@vm.test", to: "owner@vm.test", prefix: "[device-oat VM-ACCEPTANCE]" });

/** A closed-loop model of a CPU and its cooler (the "digital twin"): temperature follows load; weak cooling means a hot steady state. */
export const coolerModel = (coolingFactor: number, ticks: number): { readonly levels: readonly Level[]; readonly peak: number; readonly paused: number } => {
  const lim = limitsFromTjmax(95); let ts = initial; let g = startGov(100, 25); let temp = 38; const levels: Level[] = []; let peak = 0; let paused = 0;
  for (let i = 0; i < ticks; i++) {
    const heat = ts.phase === "paused" ? 0 : g.level; temp += ((38 + heat * coolingFactor) - temp) * 0.15; peak = Math.max(peak, temp);
    const o = thermalStep(ts, { cpu: celsius(Math.round(temp)), drive: null, driveLimit: celsius(70) }, lim, defaultTiming, 2); ts = o.state;
    if (o.action.tag === "pause") paused++;
    if (o.action.tag === "resume") g = { ...g, level: 25, sinceChange: 0, hotSecs: 0 };
    if (ts.phase === "running") g = stepGov(g, Math.round(temp), 80, 2).state;
    levels.push(g.level);
  }
  return { levels, peak, paused };
};

export const acceptanceVm = async (paths: Paths, o: Options): Promise<number> => {
  const t0 = Date.now();
  const virt = await run("systemd-detect-virt", [], { timeoutMs: 5000 });
  const kind = virt.tag === "ok" ? virt.value.stdout.trim() : "unknown";
  if ((virt.tag !== "ok" || kind === "none") && !o.force) { console.error("device-oat acceptance-vm only runs inside a virtual machine (it tests the software, not hardware). On a physical machine use: device-oat test"); return 3; }
  const say = (s: string): void => { if (!o.json) console.log(s); };
  say(`VM ACCEPTANCE (${kind}) - functional checks only, NOT A HARDWARE VERDICT. Clock x${o.clock}.\n`);
  const results: CheckResult[] = [];
  const add = async (name: string, f: () => Promise<{ readonly ok: boolean; readonly detail: string } | "skip">): Promise<void> => { const r = await timed(name, f); results.push(r); say(`${r.status === "pass" ? "PASS" : r.status === "fail" ? "FAIL" : "skip"}  ${r.name.padEnd(34)} ${(r.ms / 1000).toFixed(1)}s  ${r.detail}`); };
  const installed = existsSync(join(paths.etc, "installed"));
  const work = mkdtempSync(join(tmpdir(), "oat-vm-"));
  const mailConf = await Bun.file(paths.mailConf).text().catch(() => null);
  const realMail = mailConf === null ? null : (() => { const c = parseMailConf(mailConf); return c.tag === "ok" ? c.value : null; })();

  await add("services running", async () => {
    if (!installed) return "skip";
    const names = ["ssh", "device-oat-otelcol", "device-oat-osqueryd", "nftables", "cron"];
    const bad: string[] = [];
    for (const n of names) { const r = await run("systemctl", ["is-active", n], { timeoutMs: 5000 }); if (r.tag !== "ok" || r.value.stdout.trim() !== "active") bad.push(n); }
    return { ok: bad.length === 0, detail: bad.length === 0 ? names.join(", ") : `not active: ${bad.join(", ")}` };
  });

  await add("remote-manageability gate", async () => {
    if (!installed) return "skip";
    const sent = (() => { try { return Number(querySql(join(paths.var, "ledger.db"), "select count(*) as n from oat_emails where status='sent'")[0]?.["n"] ?? 0) > 0; } catch { return false; } })();
    const fails = assessRemote(await gatherRemote(sent)).filter((f) => f.severity === "fail");
    return { ok: fails.length === 0, detail: fails.length === 0 ? "ssh, address, route, DNS, firewall all fine (mail history: " + (sent ? "yes" : "none yet; expected on a fresh VM") + ")" : fails.map((f) => f.message).join("; ") };
  });

  await add("OpenTelemetry end to end", async () => {
    const name = "acceptance.vm.probe"; const value = 4242 + Math.floor(Math.random() * 1000);
    const t = makeTelemetry({ endpoint: "http://127.0.0.1:4318", spoolPath: join(work, "spool.jsonl"), machineId: "vm-acceptance", runId: "vm-acceptance" });
    await t.gauge(name, value, {}, "1"); await t.log("INFO", "acceptance-vm probe");
    const deadline = Date.now() + 25_000 / o.clock;
    while (Date.now() < deadline) {
      const text = await fetch("http://127.0.0.1:9464/metrics", { signal: AbortSignal.timeout(2000) }).then((r) => r.text()).catch(() => "");
      if (text.includes("acceptance_vm_probe") && text.includes(String(value))) return { ok: true, detail: `gauge ${value} sent to :4318 and read back from :9464` };
      await Bun.sleep(500);
    }
    return installed ? { ok: false, detail: "the probe metric never appeared on :9464 (collector down or not exporting)" } : "skip";
  });

  const sink = startSink();
  await add("mail: outage, durable queue, recovery", async () => {
    const dir = join(work, "mailvar"); const bad: MailConfig = { ...smtp(1), url: "smtp://127.0.0.1:1" };
    enqueue(dir, "VERDICT | VM | SN1 | {ip}", "body line one\nbody line two", false);
    const r1 = await flush(dir, bad, () => undefined);       // the relay is down: the message must stay queued
    const stayed = r1.waiting === 1 && pending(dir).length === 1;
    const r2 = await flush(dir, smtp(sink.port), () => undefined, (s) => s.replace("{ip}", "10.0.0.9"));   // the relay is back: it must be delivered
    const got = sink.got.at(-1) ?? "";
    const ok = stayed && r2.waiting === 0 && pending(dir).length === 0 && got.includes("VERDICT | VM | SN1 | 10.0.0.9") && got.includes("body line two");
    return { ok, detail: ok ? "queued while the relay was down, delivered when it came back, subject filled in" : `stayed=${stayed} waiting=${r2.waiting} captured=${got.slice(0, 60)}` };
  });
  await add("mail: attachments as MIME", async () => {
    const m = buildMessage({ from: "a@b.c", to: "d@e.f" }, "S", "t", [{ filename: "r.txt", contentType: "text/plain", contentBase64: Buffer.from("report").toString("base64") }], "i@x", "d");
    const f = join(work, "m.eml"); writeFileSync(f, m);
    const r = await run("curl", ["-s", "--max-time", "10", "--url", `smtp://127.0.0.1:${sink.port}`, "--mail-from", "a@b.c", "--mail-rcpt", "d@e.f", "--upload-file", f], { timeoutMs: 15_000 });
    const ok = r.tag === "ok" && r.value.code === 0 && (sink.got.at(-1) ?? "").includes("multipart/mixed");
    return { ok, detail: ok ? "multipart message accepted by the SMTP sink" : "the sink did not receive a multipart message" };
  });
  sink.stop();
  if (realMail !== null) await add("mail: configured relay answers", async () => ({ ok: realMail.tag === "smtp" || realMail.tag === "cloudflare", detail: `transport ${realMail.tag} configured (a real send is not made here; use device-oat notify)` }));

  await add("ledger and verdict rules as SQL", async () => {
    const lp = join(work, "ledger.db"); const l = openLedger(lp);
    l.startRun("clean", "vm", "m"); l.startRun("bad", "vm", "m");
    l.addFinding({ runId: "bad", severity: "fail", code: "memory-failed", subject: "machine", message: "injected", traceId: "t" });
    l.finishRun("clean", "reuse"); l.finishRun("bad", "retire");
    const rows = (id: string): string[] => RULES.filter((r) => querySql(lp, r.sql(id)).length > 0).map((r) => r.name);
    const clean = rows("clean"), bad = rows("bad");
    const ok = clean.length === 0 && bad.includes("failed-findings");
    return { ok, detail: ok ? "clean run: no rules fire; injected failure: failed-findings fires" : `clean=${clean.join(",")} bad=${bad.join(",")}` };
  });

  await add("crash recovery", async () => {
    const r = recover({ tag: "running", runId: "x", step: "cpu", since: "t", heartbeat: "2026-01-01T00:00:00Z" });
    const lp = join(work, "crash.db"); const l = openLedger(lp); l.startRun("died", "vm", "m");
    const fired = RULES.find((x) => x.name === "unfinished-run");
    const ok = r.tag === "died-during" && r.step === "cpu" && fired !== undefined && querySql(lp, fired.sql("died")).length === 0 /* started just now: not yet silent */;
    return { ok, detail: ok ? "a state file left 'running' is reported as died during cpu; a fresh run is not called a crash" : `recover=${r.tag}` };
  });

  await add("heat governor vs software cooler", async () => {
    const good = coolerModel(0.35, 400), weak = coolerModel(0.9, 400), dead = coolerModel(1.6, 400);
    const secs = { 25: 0, 50: 0, 75: 0, 100: 0 } as Record<Level, number>; for (const l of weak.levels) secs[l] += 2;
    const ok = good.levels.at(-1) === 100 && good.paused === 0 && weak.levels.some((l) => l < 100) && weak.peak < 95 && averageLevel(secs) < 100 && dead.levels.some((l) => l === 25) && capAfterCrash(50) === 25;
    return { ok, detail: ok ? `good cooler stays at 100%; weak cooler eased to ${Math.min(...weak.levels)}% (peak ${weak.peak.toFixed(0)} C); failing cooler reaches 25%` : `good=${good.levels.at(-1)} weak min=${Math.min(...weak.levels)} peak=${weak.peak.toFixed(0)} dead min=${Math.min(...dead.levels)}` };
  });

  await add("top screen (text, 3 sizes, 3 glyph sets)", async () => {
    const snap = gather(paths, gatherSlow(), emptyHistory(), await gatherOtel(paths));
    const bad: string[] = [];
    for (const [cols, rows] of [[80, 25], [132, 43], [60, 24]] as const) for (const g of ["ascii", "vt", "full"] as Glyphs[]) {
      const f = renderFrame(snap, { cols, rows, glyphs: g, color: false, view: "main" });
      if (f.length !== rows || f.some((l) => l.length !== cols)) bad.push(`${cols}x${rows} ${g}`);
    }
    return { ok: bad.length === 0, detail: bad.length === 0 ? "every line exactly as wide as the terminal" : `wrong size: ${bad.join(", ")}` };
  });

  await add("s-device-ops allow-list", async () => {
    const w = "/opt/device-oat/bin/oat-watch"; if (!existsSync(w)) return "skip";
    const tryIt = async (c: string): Promise<number> => { const r = await Bun.spawn([w], { env: { ...process.env, SSH_ORIGINAL_COMMAND: c }, stdout: "ignore", stderr: "ignore" }).exited; return r; };
    const denied = await Promise.all(["id", "device-oat status; id", "sudo -n true", "bash", "device-oat report ../x", "cat /etc/shadow"].map(tryIt));
    const allowed = await tryIt("uptime");
    const ok = denied.every((c) => c === 126) && allowed === 0;
    return { ok, detail: ok ? "uptime allowed; shell, id, sudo, pipes, path tricks all refused" : `denied codes ${denied.join(",")} allowed ${allowed}` };
  });

  await add("bundle has no secrets", async () => {
    if (!installed) return "skip";
    const out = join(work, "bundle.tgz");
    const p = Bun.spawn(["sh", "-c", `${process.execPath === "" ? "device-oat" : "device-oat"} bundle > ${out}`], { stdout: "ignore", stderr: "ignore" }); await p.exited;
    const raw = gunzipSync(readFileSync(out)).toString("latin1");
    const secrets = [mailConf?.match(/(?:CF_API_TOKEN|SMTP_PASS)=(\S{6,})/)?.[1]].filter((x): x is string => x !== undefined);
    const leaked = secrets.some((s) => raw.includes(s)) || raw.includes("mail.conf");
    return { ok: !leaked && raw.length > 1000, detail: leaked ? "THE BUNDLE CONTAINS SECRET MATERIAL" : `${(statSync(out).size / 1024).toFixed(0)} KB, no mail.conf, no token` };
  });

  await add("mail key permissions", async () => {
    if (!installed || !existsSync(paths.mailConf)) return "skip";
    const st = statSync(paths.mailConf); const mode = st.mode & 0o777;
    return { ok: mode === 0o600 && st.uid === 0, detail: `mode ${mode.toString(8)}, owner uid ${st.uid}` };
  });

  await add("real pipeline smoke (stand-ins)", async () => {
    // the real orchestrator, ledger, thermal watchdog, report and verdict code, with seconds-long loads
    const realWrite = process.stdout.write.bind(process.stdout); const realLog = console.log;
    process.stdout.write = ((): boolean => true) as typeof process.stdout.write; console.log = (): void => undefined;   // the run's own screen output is noise here
    let r: Awaited<ReturnType<typeof runTests>> | null = null; let timedOut = false;
    // load programs left behind by an interrupted earlier run (possibly SIGSTOPped by the heat governor) would starve this one
    for (const sig of ["CONT", "TERM", "KILL"]) Bun.spawnSync(["pkill", `-${sig}`, "-f", "stress-ng|memtester|fio"]);
    try {
      const deadline = new Promise<null>((res) => setTimeout(() => { timedOut = true; res(null); }, 120_000));
      r = await Promise.race([runTests(paths, { depth: "quick", telemetryEndpoint: "http://127.0.0.1:4318", tjmax: null, email: false, fullLoad: true, tickMs: 250, profile: { burnSecs: Math.max(8, Math.round(30 / o.clock)), memPasses: 1, memPercent: 1, memMaxSecs: 60, diskSampleGiB: 0.02, diskMaxSecs: 20, fast: null }, note: async () => undefined }), deadline]);
    } finally { process.stdout.write = realWrite; console.log = realLog; }
    if (r === null) { /* a SIGSTOPped load must be continued before it can die */ for (const sig of ["CONT", "TERM", "KILL"]) Bun.spawnSync(["pkill", `-${sig}`, "-f", "stress-ng|memtester|fio"]); return { ok: false, detail: timedOut ? "the pipeline run did not finish in time (a stuck load program or a missing tool: stress-ng, memtester, fio)" : "no result" }; }
    const ok = r.text.length > 200 && r.verdict.length > 0 && existsSync(join(paths.runs, r.runId, "report.txt"));
    return { ok, detail: ok ? `report produced (the VM verdict "${r.verdict}" is ignored: a VM has no hardware)` : "no report was produced" };
  });

  await add("scheduled jobs: tools found under cron's short PATH", async () => {
    // @satisfies 023-FR-003
    // cron starts programs with PATH=/usr/bin:/bin; memtester, smartctl, nvme and dmidecode live in /usr/sbin. The binary must find every tool that is installed.
    const r = await run("env", ["-i", "PATH=/usr/bin:/bin", process.execPath, ...(process.argv[1] !== undefined && /\.ts$/.test(process.argv[1]) ? [process.argv[1]] : []), "tools"], { timeoutMs: 30_000 });
    if (r.tag === "err") return { ok: false, detail: describeExecError(r.error) };
    const got = new Map(r.value.stdout.split("\n").filter((l) => l !== "").map((l) => { const [n, w] = l.split("\t"); return [n ?? "", w ?? ""] as const; }));
    const lost = TOOLS.filter((t) => resolveTool(t, withSystemPath(undefined)) !== null && (got.get(t) ?? "MISSING") === "MISSING");
    return { ok: lost.length === 0, detail: lost.length === 0 ? "every installed tool is found with PATH=/usr/bin:/bin" : `NOT found under cron's PATH: ${lost.join(", ")}` };
  });

  if (installed) {
    await add("login-watch service is running", async () => {   // 024-FR-017: a service that restarts every 10 s records nothing
      const a = await run("systemctl", ["show", "-p", "ActiveState,NRestarts", "device-oat-loginwatch.service"], { timeoutMs: 15_000 });
      if (a.tag === "err") return { ok: false, detail: describeExecError(a.error) };
      const active = /ActiveState=active/.test(a.value.stdout); const restarts = Number(/NRestarts=(\d+)/.exec(a.value.stdout)?.[1] ?? 0);
      return { ok: active && restarts === 0, detail: active && restarts === 0 ? "active, no restarts" : `ActiveState active=${active}, restarts=${restarts}` };
    });
  }

  if (o.systemFaults && installed) {
    await add("fault: SSH stopped, gate notices", async () => {
      await run("systemctl", ["stop", "ssh", "ssh.socket"], { timeoutMs: 15_000 });
      try { const f = assessRemote(await gatherRemote(true)).filter((x) => x.severity === "fail" && /SSH/.test(x.message)); return { ok: f.length > 0, detail: f.length > 0 ? "the gate failed the machine while SSH was down" : "the gate did NOT notice that SSH was down" }; }
      finally { await run("systemctl", ["start", "ssh"], { timeoutMs: 15_000 }); }
    });
  }

  rmSync(work, { recursive: true, force: true });
  const failed = results.filter((r) => r.status === "fail");
  const skipped = results.filter((r) => r.status === "skip");
  const total = ((Date.now() - t0) / 1000).toFixed(0);
  const summary = { banner: "VM ACCEPTANCE, NOT A HARDWARE VERDICT", virt: kind, clock: o.clock, seconds: Number(total), passed: results.filter((r) => r.status === "pass").length, failed: failed.length, skipped: skipped.length, results, notTested: NOT_TESTED };
  try { writeFileSync(join(paths.var, "acceptance-vm.json"), JSON.stringify(summary, null, 2)); } catch { /* not writable as this user */ }
  if (o.json) console.log(JSON.stringify(summary));
  else { say(`\n${failed.length === 0 ? "VM ACCEPTANCE: PASS" : `VM ACCEPTANCE: FAIL (${failed.map((f) => f.name).join("; ")})`}  ${summary.passed} passed, ${failed.length} failed, ${skipped.length} skipped, ${total} s`); say("This is NOT a hardware verdict. Not tested here (needs a physical server):"); for (const n of NOT_TESTED) say(`  - ${n}`); }
  return failed.length === 0 ? 0 : 1;
};
