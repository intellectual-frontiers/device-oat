/**
 * `device-ops oat readiness` (spec 033 FR-009): read, judge, step the state machine, store, and emit everything (ledger, banner, OpenTelemetry, OSCAL, mail on a change).
 *
 * @module
 */
import { join } from "node:path";
import { hostname } from "node:os";
import { readFileSync } from "node:fs";
import type { Paths } from "../core/paths.ts";
import { openLedger } from "../ledger/ledger.ts";
import { makeTelemetry } from "../otel/emit.ts";
import { settleRehearsal } from "../readiness/rehearsal.ts";
import { baselineOf, PROBE, readBaseline, runCanaries, scrub, writeBaseline } from "../readiness/probes.ts";
import { jobFits, readJobs } from "../readiness/jobs.ts";
import { collectFacts } from "../readiness/facts.ts";
import { judgeFacts } from "../readiness/judge.ts";
import { CONFIRM, type Change, type Tracked, step } from "../readiness/machine.ts";
import { type Component, COMPONENTS, type ReadinessReport, type Seen, worstOf } from "../readiness/model.ts";
import { bannerLine, changeLabel, changeOf, changeText, gaugesOf, oscalOf } from "../readiness/report.ts";
import { BANNER_FILE, OSCAL_FILE, appendHistory, readHistory, readStore, writeAtomic, writeStore } from "../readiness/store.ts";
import { sendNotice } from "./notice.ts";

export interface ReadinessOptions { readonly json: boolean; readonly oscal: boolean; readonly banner: boolean; readonly mail: boolean; readonly telemetryEndpoint: string }

/** What one run makes of a report and the stored states: the new tracked states and the changes. Pure. */
export const advance = (report: ReadinessReport, prev: Readonly<Partial<Record<Component, Tracked>>>): { readonly tracked: Readonly<Partial<Record<Component, Tracked>>>; readonly changes: ReadonlyMap<Component, Change>; readonly overall: Seen } => {
  const tracked: Partial<Record<Component, Tracked>> = {}; const changes = new Map<Component, Change>();
  for (const c of report.components) {
    const r = step(prev[c.component] ?? null, c.state, report.at);
    tracked[c.component] = r.next;
    if (r.change !== null) changes.set(c.component, r.change);
  }
  return { tracked, changes, overall: worstOf(COMPONENTS.flatMap((c) => { const t = tracked[c]; return t === undefined ? [] : [t.state]; })) };
};

/** Why a state differs from what the signals show now: the machine holds it until the change has been seen often enough. */
export const holdNote = (observed: Seen, t: Tracked | undefined): string => {
  if (t === undefined || t.state === observed || observed === "unknown" || t.state === "unknown") return "";
  const p = t.pending;
  return p === null ? `held at ${t.state}; the signals now say ${observed}` : `held at ${t.state} until ${CONFIRM[p.dir]} ${p.dir === "better" ? "clean" : "worse"} readings in a row (${p.count} so far); the signals now say ${observed}`;
};

const machineId = (): string => { try { return readFileSync("/etc/machine-id", "utf8").trim(); } catch { return "unknown"; } };

// @satisfies 033-FR-009
// @satisfies 033-FR-010
export const readinessCommand = async (paths: Paths, o: ReadinessOptions): Promise<number> => {
  const dir = paths.var;
  const base = await collectFacts(process.env["DEVICE_OAT_ROOT"] ?? "/");
  const history = readHistory(dir), store = readStore(dir);
  // the probes exercise the machine a little; each learns its own normal in the first week
  let baseline = readBaseline(dir);
  if (baseline === null) {
    const seen = history.flatMap((f) => (f.canary === undefined ? [] : [{ t: Date.parse(f.at), ms: f.canary.fsyncMs }]));
    const first = seen[0], last = seen[seen.length - 1];
    if (first !== undefined && last !== undefined && seen.length >= PROBE.baselineMinReadings && (last.t - first.t) / 86_400_000 >= PROBE.baselineMinDays) { baseline = baselineOf(seen.map((x) => x.ms)); writeBaseline(dir, baseline); }
  }
  const canary = runCanaries(join(dir, "probe"));
  const lastBoot = base.bootTimes?.at(-1);
  const rehearsal = await settleRehearsal(dir, base.at, base.bootId, lastBoot !== undefined && !lastBoot.unclean);
  const now = { ...base, ...(rehearsal === null ? {} : { rehearsal }), canary: { ...canary, baselineMs: baseline?.medianMs ?? null, baselineMadMs: baseline?.madMs ?? null }, scrub: scrub(join(dir, "probe")) };
  const observed = judgeFacts(now, history);
  const { tracked, changes, overall } = advance(observed, store.components);
  // the report shows the states the machine stands by (after hysteresis), with what was observed beside it
  const stood: ReadinessReport = { ...observed, overall, components: observed.components.map((c) => ({ ...c, state: tracked[c.component]?.state ?? c.state, note: holdNote(c.state, tracked[c.component]) })) };
  // @satisfies 033-FR-018
  const jobList = readJobs(dir);
  if (jobList.tag === "err") console.error(`readiness: ${jobList.error}`);
  const fits = jobList.tag === "ok" ? jobFits(jobList.value, stood) : [];
  const report: ReadinessReport = fits.length === 0 ? stood : { ...stood, jobs: fits };
  appendHistory(dir, now);
  writeStore(dir, { recordVersion: 1, updatedAt: report.at, overall, components: tracked });

  writeAtomic(join(dir, BANNER_FILE), bannerLine(report), 0o644);
  const doc = oscalOf(report, hostname());
  writeAtomic(join(paths.reports, OSCAL_FILE), `${JSON.stringify(doc, null, 2)}\n`, 0o644);

  // @satisfies 033-FR-008
  try {
    const led = openLedger(join(dir, "ledger.db"));
    try {
      const evidence = (cs: readonly typeof report.components[number][]): string => cs.flatMap((c) => c.signals.filter((s) => s.state !== "ready")).map((s) => `${s.subject === "" ? "" : `${s.subject}: `}${s.note}`).join("; ");
      led.setReadiness([
        { component: "device", state: overall, since: report.at, observedAt: report.at, trend: "unknown", signalsJson: "[]", evidence: evidence(report.components) },
        ...fits.map((f) => ({ component: `job:${f.name}`, state: f.fit === "fit" ? "ready" : f.fit === "watch" ? "degraded" : f.fit === "unfit" ? "at-risk" : "unknown", since: report.at, observedAt: report.at, trend: "unknown", signalsJson: "[]", evidence: f.because.join("; ") })),
        ...report.components.map((c) => ({ component: c.component, state: c.state, since: tracked[c.component]?.since ?? report.at, observedAt: report.at, trend: c.trend, signalsJson: JSON.stringify(c.signals), evidence: [evidence([c]), c.note ?? ""].filter((x) => x !== "").join("; ") })),
      ]);
    } finally { led.close(); }
  } catch { /* a ledger that cannot be written must not stop the other outputs */ }

  // @satisfies 033-FR-007
  const t = makeTelemetry({ endpoint: o.telemetryEndpoint, spoolPath: join(paths.otel, "spool.jsonl"), machineId: machineId(), runId: `readiness-${Math.floor(Date.parse(report.at) / 1000)}` });
  for (const g of gaugesOf(report)) await t.gauge(g.name, g.value, g.attrs, g.unit);
  const change = changeOf(report, changes, store.updatedAt === "" ? null : store.overall);
  if (change !== null) await t.log(change.direction === "worse" ? "WARN" : "INFO", `readiness ${change.direction}: ${change.changes.map((x) => `${x.component} ${x.from ?? "first"} -> ${x.to}`).join(", ")}`, { "device.readiness.overall": overall });

  // @satisfies 033-FR-005
  if (change !== null && o.mail) await sendNotice(paths, changeLabel(change), changeText(change), { readiness: { ...change, changes: change.changes.map((x) => ({ ...x, signals: x.signals.map((s) => ({ ...s })) })), current: change.current.map((x) => ({ ...x })), signals: change.signals.map((s) => ({ ...s })), overall: { ...change.overall } } });

  if (o.oscal) console.log(JSON.stringify(doc, null, 2));
  else if (o.json) console.log(JSON.stringify({ report, changes: [...changes].map(([component, c]) => ({ component, ...c })) }, null, 2));
  else if (o.banner) process.stdout.write(bannerLine(report));
  else {
    console.log(bannerLine(report).trimEnd());
    for (const c of report.components) { console.log(`\n${c.component}: ${c.state}${c.trend === "unknown" ? "" : ` (${c.trend})`}`); for (const s of c.signals) console.log(`  ${s.state.padEnd(8)} ${s.subject === "" ? "" : `${s.subject}: `}${s.note}`); }
  }
  return 0;
};
