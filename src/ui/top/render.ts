/** Pure screen renderer for `device-oat top`: Snapshot + terminal facts in, lines of text out. Works on a Linux console (16 colours, plain glyphs) and over SSH. */
import { assertNever } from "../../core/result.ts";
import type { Snapshot } from "./types.ts";

export type Glyphs = "full" | "vt" | "ascii";
export type View = "main" | "log" | "problems" | "disks" | "help";
export interface Term { readonly cols: number; readonly rows: number; readonly glyphs: Glyphs; readonly color: boolean; readonly view: View }

/** Which glyph set is safe here? A non-UTF-8 locale or a dumb terminal gets ASCII; the Linux console gets only box and block characters. */
export const pickGlyphs = (env: Readonly<Record<string, string | undefined>>, forceAscii = false): Glyphs => {
  const loc = `${env["LC_ALL"] ?? ""}${env["LC_CTYPE"] ?? ""}${env["LANG"] ?? ""}`.toLowerCase();
  if (forceAscii || env["OAT_ASCII"] === "1" || !/utf-?8/.test(loc) || env["TERM"] === "dumb" || env["TERM"] === undefined) return "ascii";
  return env["TERM"] === "linux" ? "vt" : "full";
};

const SGR = /\x1b\[[0-9;]*m/g;
const vlen = (s: string): number => s.replace(SGR, "").length;
/** Truncate to w visible characters (escapes kept intact) and pad with spaces. */
const fit = (s: string, w: number): string => {
  if (w <= 0) return "";
  let out = ""; let n = 0; let i = 0; let cut = false;
  while (i < s.length) {
    const m = /^\x1b\[[0-9;]*m/.exec(s.slice(i));
    if (m !== null) { out += m[0]; i += m[0].length; continue; }
    if (n >= w) { cut = true; break; }
    out += s[i]; n++; i++;
  }
  return out + (cut && out.includes("\x1b") ? "\x1b[0m" : "") + " ".repeat(Math.max(0, w - n));
};

interface Pal { (c: "ok" | "warn" | "bad" | "title" | "dim" | "none", s: string): string }
const palette = (color: boolean): Pal => (c, s) => {
  if (!color || c === "none") return s;
  const code = { ok: "32", warn: "33", bad: "1;31", title: "1;36", dim: "90" }[c];
  return `\x1b[${code}m${s}\x1b[0m`;
};
const band = (color: boolean, kind: "ok" | "warn" | "ask" | "bad", s: string): string => !color ? s : `\x1b[${kind === "warn" ? "1;30;43" : `1;97;${{ ok: "42", ask: "45", bad: "41" }[kind]}`}m${s}\x1b[0m`;

const BOX = { full: ["┌", "┐", "└", "┘", "─", "│"], vt: ["┌", "┐", "└", "┘", "─", "│"], ascii: ["+", "+", "+", "+", "-", "|"] } as const;
const SPARK = { full: "▁▂▃▄▅▆▇█", vt: " ░▒▓█", ascii: " .:-=+*#" } as const;
const FILL = { full: ["█", "░"], vt: ["█", "░"], ascii: ["#", "-"] } as const;

export const spark = (vals: readonly number[], width: number, g: Glyphs, lo?: number, hi?: number): string => {
  const v = vals.slice(-width);
  if (v.length === 0) return " ".repeat(width);
  const a = lo ?? Math.min(...v); const b = hi ?? Math.max(...v); const set = SPARK[g];
  const out = v.map((x) => set[b <= a ? 0 : Math.max(0, Math.min(set.length - 1, Math.round(((x - a) / (b - a)) * (set.length - 1))))]).join("");
  return out.padStart(width, " ");
};
export const bar = (frac: number, width: number, g: Glyphs): string => {
  const n = Math.max(0, Math.min(width, Math.round(frac * width)));
  return FILL[g][0].repeat(n) + FILL[g][1].repeat(width - n);
};
const hms = (s: number): string => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const gib = (m: number): string => `${(m / 1024).toFixed(1)}G`;

const panel = (title: string, body: readonly string[], w: number, h: number, g: Glyphs, p: Pal): string[] => {
  const [tl, tr, bl, br, hz, vt] = BOX[g];
  const inner = w - 2; const label = ` ${title} `;
  const out = [p("dim", tl) + p("title", label) + p("dim", hz.repeat(Math.max(0, inner - label.length)) + tr)];
  for (let i = 0; i < h - 2; i++) out.push(p("dim", vt) + fit(` ${body[i] ?? ""}`, inner) + p("dim", vt));
  out.push(p("dim", bl + hz.repeat(inner) + br));
  return out;
};

/** The headline: one colour, one sentence, worded as well as coloured. */
export const headline = (s: Snapshot): { readonly kind: "ok" | "warn" | "ask" | "bad"; readonly text: string } => {
  const fails = s.findings.filter((f) => f.severity === "fail").length;
  switch (s.phase) {
    case "ready": return { kind: "ask", text: "READY: REMOVE THE USB STICK, THEN PRESS THE POWER BUTTON" };
    case "crashed": return { kind: "bad", text: "THE LAST RUN STOPPED UNEXPECTEDLY" };
    case "finished": return { kind: s.verdict !== null && /RETIRE|FAIL/i.test(s.verdict) ? "bad" : "ok", text: `FINISHED: ${s.verdict ?? "see the report"}. Nothing more will run; the machine stays on until you switch it off` };
    case "idle": return { kind: "ok", text: "IDLE - no test running" };
    case "testing":
      if (s.heartbeatAgeS !== null && s.heartbeatAgeS > 90) return { kind: "bad", text: `NO SIGN OF LIFE FROM THE TEST FOR ${Math.round(s.heartbeatAgeS)} s` };
      if (fails > 0) return { kind: "bad", text: `${fails} PROBLEM${fails > 1 ? "S" : ""} FOUND - still testing, leave it alone` };
      if (s.heat !== null && s.heat.state === "paused") return { kind: "bad", text: `PAUSED FOR HEAT: CPU ${s.heat.tempC ?? "?"}C, waiting to cool` };
      if (s.heat !== null && s.heat.state === "easing") return { kind: "warn", text: `EASING OFF: CPU ${s.heat.tempC ?? "?"}C, load ${s.heat.level}% to stay cool` };
      if (s.heat !== null && s.heat.state === "no-sensor") return { kind: "warn", text: `TESTING at ${s.heat.level}%: no temperature sensor` };
      if (s.heat !== null && s.heat.simulated) return { kind: "warn", text: "TESTING with a SIMULATED temperature (test mode)" };
      return { kind: "ok", text: s.heat !== null && s.heat.state === "ramping" ? `TESTING - ramping load up (${s.heat.level}%), leave it alone` : "TESTING - leave it alone" };
    default: return assertNever(s.phase);
  }
};

const kfmt = (n: number): string => n >= 10000 ? `${(n / 1000).toFixed(0)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
const mainPanels = (s: Snapshot, pw: number, g: Glyphs, p: Pal): { readonly cpu: string[]; readonly mem: string[]; readonly disks: string[]; readonly net: string[]; readonly remote: string[]; readonly otel: string[]; readonly prob: string[] } => {
  const iw = pw - 3; const sw = Math.max(8, iw);
  const t = s.cpu.tempC;
  const tc = t === null ? "none" : t >= 90 ? "bad" : t >= 80 ? "warn" : "ok";
  const cpu = [
    s.heat !== null ? `${s.heat.state === "easing" ? p("warn", `LOAD ${s.heat.level}%`) : `load ${s.heat.level}%`} (cap ${s.heat.cap}%${s.heat.boostOff ? ", turbo off" : ""})  ${p(tc, t === null ? "no sensor" : `${t.toFixed(0)}C`)}${s.heat.noSensor ? "" : ` / ease at ${s.heat.soft.toFixed(0)}C`}` : `load ${s.cpu.load1.toFixed(1)}/${s.cpu.threads} ${s.otel.up ? p("dim", "(OTel)") : ""} temp ${p(tc, t === null ? "no sensor" : `${t.toFixed(0)}C`)}${s.cpu.throttle !== null && s.cpu.throttle > 0 ? p("warn", `  throttling now (${s.cpu.throttle} events in the last minute)`) : ""}`,
    p(tc, bar(Math.min(1, s.cpu.load1 / Math.max(1, s.cpu.threads)), sw, g)),
    p("dim", spark(s.cpu.tempHist, sw, g, 30, 100)) + (s.otel.up ? "" : ""),
  ];
  const used = s.mem.totalMiB > 0 ? 1 - s.mem.freeMiB / s.mem.totalMiB : 0;
  const mem = [`free ${gib(s.mem.freeMiB)} of ${gib(s.mem.totalMiB)}`, bar(used, sw, g), p("dim", spark(s.mem.freeHist.map((x) => -x), sw, g))];
  const disks = s.disks.length === 0 ? [p("warn", "no disks seen")] : s.disks.slice(0, 3).map((d) => `${d.name.slice(0, 8).padEnd(9)}${d.size.padEnd(6)}${d.tempC === null ? "" : `${d.tempC.toFixed(0)}C `}${d.role} ${d.model}`);
  const net = [...s.nics.slice(0, 2).map((n) => `${n.name} ${n.up ? p("ok", "UP") : p("bad", "DOWN")} ${n.speed} ${n.addr}`), `mail: ${p("ok", `sent ${s.mail.sent}`)}  waiting ${s.mail.waiting > 0 ? p("warn", String(s.mail.waiting)) : "0"}  ${s.mail.rejected > 0 ? p("bad", `failed ${s.mail.rejected}`) : "failed 0"}`];
  const yn = (b: boolean): string => b ? p("ok", "yes") : p("bad", "NO");
  const login = s.remote.loginSeen === null ? p("dim", "unknown") : s.remote.loginSeen ? p("ok", "PROVEN") : p("dim", "not tried yet (log in once to prove it)");
  const remote = [`ssh ${yn(s.remote.ssh)}  collector ${yn(s.remote.collector)}  metrics ${yn(s.remote.metrics)}`, `AI account ${s.remote.watchAccount ? p("ok", "present") : p("warn", "none")}`, `remote login ${login}`];
  const o = s.otel; const fresh = o.lastWriteAgeS;
  const live = o.up && fresh !== null && fresh < 120;
  const otel = [
    live ? p("ok", `OTel LIVE: last sample ${Math.round(fresh ?? 0)}s ago`) : o.up ? p("warn", `OTel up, no new data ${fresh === null ? "yet" : `for ${Math.round(fresh)}s`}`) : p("bad", "OTel NOT RECEIVING: collector down"),
    `:9464 ${o.series} series / ${o.names} metrics  ${o.scrapeMs ?? "-"}ms`,
    `on disk: logs ${kfmt(o.stored.logs)} metrics ${kfmt(o.stored.metrics)} traces ${kfmt(o.stored.traces)}`,
  ];
  const prob = s.findings.length === 0 ? [p("ok", "none so far")] : s.findings.slice(0, 3).map((f) => p(f.severity === "fail" ? "bad" : "warn", `${f.severity.toUpperCase()} ${f.message}`));
  return { cpu, mem, disks, net, remote, otel, prob };
};

export const renderFrame = (s: Snapshot, term: Term): string[] => {
  const { cols, rows, glyphs: g } = term; const p = palette(term.color);
  const lines: string[] = [];
  const h = headline(s);
  const clock = new Date(s.at).toISOString().slice(11, 19);
  lines.push(band(term.color, h.kind, fit(` DEVICE-OAT  ${s.host}  ${s.addrs[0] ?? "no address"}   ${h.text}`, cols)));
  const pct = s.stepTotal > 0 ? s.stepIndex / s.stepTotal : 0;
  const left = s.boundS !== null && s.elapsedS !== null ? `  up to ${hms(Math.max(0, s.boundS - s.elapsedS))} left` : "";
  const beat = s.heartbeatAgeS === null ? "" : `  heartbeat ${Math.round(s.heartbeatAgeS)}s`;
  lines.push(fit(` ${s.phase === "testing" || s.phase === "finished" ? `step ${s.stepIndex}/${s.stepTotal} ${s.step}` : s.phase}  [${bar(pct, Math.max(6, Math.min(24, cols - 72)), g)}] ${Math.round(pct * 100)}%${s.elapsedS !== null ? `  ${hms(s.elapsedS)}` : ""}${left.replace("up to ", "<").replace(" left", "")}${beat}  try ${s.attempt}/3`, cols));
  const foot = fit(p("dim", ` q quit  l logs  p problems  d disks  m main  ? help  (device-oat otel: browse telemetry)   updated ${clock} UTC   (q: console login when finished; never stops a test)`), cols);
  const room = rows - lines.length - 1;
  const full = (title: string, body: readonly string[]): string[] => panel(title, body.slice(0, room - 2), cols, Math.max(3, room), g, p);
  switch (term.view) {
    case "log": lines.push(...full("LOG", s.log.slice(-(room - 2)))); break;
    case "problems": lines.push(...full("PROBLEMS", s.findings.length === 0 ? ["none so far"] : s.findings.map((f) => `${f.severity.toUpperCase()} ${f.code}: ${f.message}`))); break;
    case "disks": lines.push(...full("DISKS", s.disks.map((d) => `${d.name.padEnd(8)} ${d.size.padEnd(8)} ${d.role.padEnd(12)} ${d.tempC === null ? "   " : `${d.tempC.toFixed(0)}C`} ${d.model}`))); break;
    case "help": lines.push(...full("KEYS", ["q  quit this screen (the test keeps running)", "m  main screen", "l  log", "p  problems", "d  disks", "?  this help", "", "Other ways to look: device-oat status [--json], device-oat logs -f, device-oat report"])); break;
    case "main": if (s.phase === "ready") {
      const big = ["", "", "   THE MACHINE IS INSTALLED AND CHECKED.", "", "   1.  PULL OUT THE USB STICK", "   2.  KEEP THE NETWORK CABLE PLUGGED IN", "   3.  PRESS THE POWER BUTTON", "", "   The tests start by themselves. No keyboard or login needed.", `   Email "READY TO TRIAGE": ${s.mail.sent > 0 ? p("ok", "sent") : s.mail.waiting > 0 ? p("warn", "waiting to send (is the network cable in?)") : "sending..."}`, "   This machine switches itself off in about a minute."];
      lines.push(...panel("READY TO TRIAGE", big, cols, Math.max(3, room), g, p));
      break;
    } else {
      const wide = cols >= 76; const pw = wide ? Math.floor(cols / 2) : cols; const pw2 = wide ? cols - pw : cols;
      const m = mainPanels(s, Math.min(pw, pw2), g, p);
      const pair = (a: [string, readonly string[]], b: [string, readonly string[]]): string[] => {
        const hh = Math.min(5, Math.max(a[1].length, b[1].length) + 2);
        const l = panel(a[0], a[1], pw, hh, g, p); const r = panel(b[0], b[1], pw2, hh, g, p);
        return wide ? l.map((x, i) => x + (r[i] ?? "")) : [...l, ...r];
      };
      const body = [...pair(["CPU", m.cpu], ["MEMORY", m.mem]), ...pair(["DISKS", m.disks], ["NETWORK + EMAIL", m.net]), ...pair(["REMOTE ACCESS", m.remote], ["OPENTELEMETRY", m.otel])];
      const logRoom = room - body.length;
      lines.push(...body.slice(0, room));
      if (logRoom >= 4) {
        if (wide) { const l = panel("PROBLEMS", m.prob.length > 0 && s.findings.length > 0 ? s.findings.slice(0, logRoom - 2).map((f) => p(f.severity === "fail" ? "bad" : "warn", `${f.severity.toUpperCase()} ${f.message}`)) : m.prob, pw, logRoom, g, p); const r = panel("LOG", s.log.slice(-(logRoom - 2)), pw2, logRoom, g, p); lines.push(...l.map((x, i) => x + (r[i] ?? ""))); }
        else lines.push(...panel("LOG", s.log.slice(-(logRoom - 2)), cols, logRoom, g, p));
      }
      break;
    }
    default: assertNever(term.view);
  }
  while (lines.length < rows - 1) lines.push(" ".repeat(cols));
  lines.length = Math.min(lines.length, rows - 1);
  lines.push(foot);
  return lines.map((l) => (vlen(l) < cols ? fit(l, cols) : l));
};
