/** Gathers a Snapshot from what is already on the machine: run state, ledger, sensors, sysfs, journal. Read-only; every source may be missing. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { hostname, networkInterfaces, totalmem, uptime } from "node:os";
import { join } from "node:path";
import type { Paths } from "../../core/paths.ts";
import { loadConfig } from "../../core/config.ts";
import { loadState } from "../../run/state.ts";
import { querySql } from "../../ledger/ledger.ts";
import { cpuSensors, hottest, throttleCount } from "../../thermal/sensors.ts";
import { pending } from "../../mail/outbox.ts";
import type { HeatInfo, DiskRow, FindingRow, MailStats, NicRow, OtelStats, Phase, Snapshot } from "./types.ts";

const sh = (argv: readonly string[]): string => { try { return Bun.spawnSync([...argv], { stdout: "pipe", stderr: "ignore", timeout: 4000 }).stdout.toString().trim(); } catch { return ""; } };
const read = (f: string): string => { try { return readFileSync(f, "utf8").trim(); } catch { return ""; } };
const listening = (port: number): boolean => sh(["ss", "-H", "-ltn", `sport = :${port}`]) !== "";
const runStart = (id: string): number | null => { const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(id); return m === null ? null : Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!); };

/** Slow facts are refreshed rarely by the caller and passed back in. */
/** Kernel thermal-throttle events are a running total since boot; only events in the last minute mean "throttling now". */
const thrSeen: { t: number; n: number }[] = [];
const recentThrottle = (now: number): number | null => {
  const n = throttleCount(); if (n === null) return null;
  thrSeen.push({ t: now, n }); while (thrSeen.length > 1 && now - (thrSeen[1]?.t ?? now) > 60_000) thrSeen.shift();
  return Math.max(0, n - (thrSeen[0]?.n ?? n));
};
export interface Slow { readonly disks: readonly DiskRow[]; readonly loginSeen: boolean | null; readonly at: number }
export const gatherSlow = (): Slow => {
  const j = (() => { try { return JSON.parse(sh(["lsblk", "-J", "-d", "-o", "NAME,SIZE,MODEL,RM,LABEL,TYPE"])) as { blockdevices?: { name: string; size: string; model: string | null; rm: boolean | string | number; label: string | null; type: string }[] }; } catch { return {}; } })();
  const rootDisk = sh(["sh", "-c", "lsblk -no PKNAME $(findmnt -no SOURCE /) 2>/dev/null | head -1"]);
  const disks = (j.blockdevices ?? []).filter((d) => d.type === "disk").map((d): DiskRow => ({ name: d.name, size: d.size, model: (d.model ?? "").trim(), role: d.name === rootDisk ? "system" : d.label === "OAT" ? "stick" : String(d.rm) === "true" || String(d.rm) === "1" ? "removable" : "data", tempC: null }));
  const log = sh(["journalctl", "-u", "ssh", "--no-pager", "-o", "cat", "--since", "-30d"]);
  return { disks, loginSeen: /Accepted (publickey|password|keyboard-interactive\/pam) for (s-device-oat|snshah) from/.test(log) ? true : log === "" ? null : false, at: Date.now() };
};

/** Scrape the local collector exactly as Prometheus would, and count what it has stored on disk: this is the proof OpenTelemetry is alive. */
export const gatherOtel = async (paths: Paths): Promise<OtelStats> => {
  const t0 = Date.now();
  const text = await fetch("http://127.0.0.1:9464/metrics", { signal: AbortSignal.timeout(2500) }).then((r) => r.ok ? r.text() : null).catch(() => null);
  const lines = text === null ? [] : text.split("\n").filter((l) => l !== "" && !l.startsWith("#"));
  const val = (re: RegExp): number | null => { const l = lines.find((x) => re.test(x)); const v = l === undefined ? NaN : Number(l.slice(l.lastIndexOf(" ") + 1)); return Number.isFinite(v) ? v : null; };
  const count = (kind: string): number => Number(sh(["sh", "-c", `cat ${paths.otel}/${kind}*.jsonl ${paths.otel}/${kind}/*.jsonl 2>/dev/null | wc -l`])) || 0;
  const newest = Number(sh(["sh", "-c", `find ${paths.otel} -name '*.jsonl' -printf '%T@\\n' 2>/dev/null | sort -n | tail -1`]));
  return {
    up: text !== null, series: lines.length, names: new Set(lines.map((l) => l.replace(/[{ ].*/, ""))).size, scrapeMs: text === null ? null : Date.now() - t0,
    stored: { logs: count("logs"), metrics: count("metrics"), traces: count("traces") }, lastWriteAgeS: Number.isFinite(newest) && newest > 0 ? Math.max(0, Date.now() / 1000 - newest) : null,
    loadFromProm: val(/^system_cpu_load_average_1m/), cpuTempFromProm: ((): number | null => { const v = val(/^cpu_temperature/); return v !== null && v > 0 ? v : null; })(),
  };
};

const mailStats = (paths: Paths, startMs: number | null): MailStats => {
  const rows = (() => { try { return querySql(join(paths.var, "ledger.db"), "select status, at from oat_emails"); } catch { return []; } })();
  const mine = rows.filter((r) => startMs === null || Date.parse(String(r["at"])) >= startMs - 3600_000);   // from an hour before the run: includes the READY and STARTED mails
  const n = (st: string): number => mine.filter((r) => r["status"] === st).length;
  return { sent: n("sent"), queued: n("queued"), rejected: n("rejected"), waiting: (() => { try { return pending(paths.var).length; } catch { return 0; } })() };
};

export interface History { readonly temp: number[]; readonly load: number[]; readonly free: number[] }

export const gather = (paths: Paths, slow: Slow, hist: History, otel: OtelStats): Snapshot => {
  const now = Date.now();
  const dirs = (() => { try { return readdirSync(paths.runs).sort(); } catch { return []; } })();
  const id = dirs.at(-1) ?? null;
  const st = id === null ? null : loadState(join(paths.runs, id, "state.json"));
  const phaseFile = (() => { try { return statSync(join(paths.var, "phase")).mtimeMs < now - uptime() * 1000 - 5000 ? "" : read(join(paths.var, "phase")); } catch { return ""; } })();   // a marker left by an earlier boot says nothing about this one
  const finished = existsSync(join(paths.var, "acceptance.done"));
  const phase: Phase = finished ? "finished" : phaseFile === "ready" ? "ready" : st !== null && st.tag === "crashed" ? "crashed" : st !== null && st.tag === "running" ? "testing" : phaseFile === "testing" ? "testing" : "idle";
  const step = st !== null && st.tag === "running" ? st.step : finished ? "report" : "";
  // the mails and the screen use the same six numbered steps; memory, cpu and disks are parts of step 3
  const HUMAN: Record<string, number> = { inventory: 1, "smart-before": 2, wipe: 3, memory: 3, cpu: 3, disks: 3, "smart-after": 4, verdict: 5, report: 6 };
  const idx = step === "" ? 0 : HUMAN[step] ?? 0;
  const start = id === null ? null : runStart(id);
  const depth = (() => { try { return loadConfig(paths.config).depth; } catch { return "standard" as const; } })();
  const boundS = { fast: 0.3, quick: 1, moderate: 0.5, standard: 3, thorough: 10 }[depth] * 3600;
  const hot = hottest(cpuSensors());
  const load1 = otel.loadFromProm ?? (Number(read("/proc/loadavg").split(" ")[0] ?? 0) || 0);   // the graph is fed by OpenTelemetry when the collector answers
  const mi = (k: string): number => { const m = new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(read("/proc/meminfo")); return m === null ? 0 : Math.round(Number(m[1]) / 1024); };
  const threads = Number(sh(["nproc"])) || 1;
  const tempNow = otel.cpuTempFromProm ?? (hot === null ? null : Number(hot.value)); if (tempNow !== null) hist.temp.push(tempNow); hist.load.push(load1); hist.free.push(mi("MemAvailable"));
  for (const a of [hist.temp, hist.load, hist.free]) while (a.length > 300) a.shift();
  const nics: NicRow[] = Object.entries(networkInterfaces()).filter(([n]) => n !== "lo").map(([n, l]) => {
    const v4 = (l ?? []).find((a) => a.family === "IPv4");
    const speed = read(`/sys/class/net/${n}/speed`);
    return { name: n, up: read(`/sys/class/net/${n}/operstate`) === "up" && v4 !== undefined, speed: Number(speed) > 0 ? `${Number(speed) >= 1000 ? Number(speed) / 1000 : speed}${Number(speed) >= 1000 ? "G" : "M"}` : "", addr: v4?.address ?? "" };
  });
  const findings: FindingRow[] = (() => {
    try { return querySql(join(paths.var, "ledger.db"), "select severity, code, message from oat_findings where run_id=(select run_id from oat_runs order by started_at desc limit 1) order by id desc limit 50").map((r) => ({ severity: r["severity"] === "fail" ? "fail" as const : "warn" as const, code: String(r["code"]), message: String(r["message"]) })); } catch { return []; }
  })();
  const log = sh(["journalctl", "-b", "-n", "40", "--no-pager", "-o", "short-iso", "-u", "device-oat-firstboot", "-u", "device-oat-otelcol", "-u", "ssh"]).split("\n").filter((l) => l !== "").map((l) => l.replace(/^\d{4}-\d{2}-\d{2}T/, "").replace(/\+0000|\+\d{4}/, "").replace(/ [\w.-]+ /, " "));
  const flog = read(join(paths.var, "firstboot.log")).split("\n").slice(-20).map((l) => l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\r/g, "").trim()).filter((l) => l !== "" && (phase === "ready" || !/REMOVE THE USB STICK|PULL OUT THE USB STICK|READY TO TRIAGE/.test(l)));   // once past the READY boot, its instructions are history
  return {
    at: now, host: hostname(), addrs: nics.filter((n) => n.addr !== "").map((n) => n.addr), uptime: sh(["uptime", "-p"]),
    phase, step: step === "" ? phase : step, stepIndex: idx, stepTotal: 6,
    elapsedS: start === null || phase === "idle" || phase === "ready" ? null : Math.max(0, Math.round((now - start) / 1000)), boundS: phase === "testing" ? boundS : null,
    attempt: Number(read(join(paths.var, "attempts")) || "0"), verdict: finished ? read(join(paths.var, "acceptance.done")) : null,
    heartbeatAgeS: st !== null && st.tag === "running" ? Math.max(0, (now - Date.parse(st.heartbeat)) / 1000) : null,
    cpu: { tempC: tempNow, load1, threads, tempHist: [...hist.temp], loadHist: [...hist.load], throttle: recentThrottle(now) },
    mem: { totalMiB: Math.round(totalmem() / 1048576), freeMiB: mi("MemAvailable"), freeHist: [...hist.free] },
    heat: (() => { try { const j = JSON.parse(read(join(paths.var, "thermal.json"))) as HeatInfo; return j.running && phase === "testing" ? j : null; } catch { return null; } })(),
    disks: slow.disks, nics, otel, mail: mailStats(paths, start),
    remote: { ssh: sh(["systemctl", "is-active", "ssh"]) === "active", collector: listening(4318), metrics: listening(9464), watchAccount: /^s-device-oat:/m.test(read("/etc/passwd")), loginSeen: slow.loginSeen, mailPending: (() => { try { return pending(paths.var).length; } catch { return 0; } })() },
    findings, log: [...log.slice(-10), ...flog].slice(-40),
  };
};
export const emptyHistory = (): History => ({ temp: [], load: [], free: [] });
