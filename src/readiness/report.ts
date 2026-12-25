/**
 * The outputs of a readiness run, each made from the one `ReadinessReport` (spec 033): the typed mail record, the plain words, the banner, the OpenTelemetry records and the OSCAL document.
 *
 * @module
 */
import { err, ok, type Result } from "../core/result.ts";
import type { Json } from "../mail/fleet-message.ts";
import { jobsLine } from "./jobs.ts";
import type { Change } from "./machine.ts";
import { COMPONENTS, type Component, type ComponentVerdict, NIST_OF, type ReadinessReport, type Seen, type Signal, type State, isComponent, isSeen, isState, isTrend, rank, STATES } from "./model.ts";

export const READINESS_CHANGE_VERSION = 1;
export const READINESS_WORSE_LABEL = "READINESS WORSE";
export const READINESS_BETTER_LABEL = "READINESS BETTER";

export interface ComponentChange { readonly component: Component; readonly from: Seen | null; readonly to: State; readonly signals: readonly Signal[] }
/** The record a readiness mail carries as `data.readiness`: what changed, and the whole current picture so a queue reader needs no second query. */
export interface ReadinessChange {
  readonly recordVersion: typeof READINESS_CHANGE_VERSION;
  readonly at: string;
  readonly direction: "worse" | "better";
  readonly overall: { readonly from: Seen | null; readonly to: Seen };
  readonly changes: readonly ComponentChange[];
  readonly current: readonly { readonly component: Component; readonly state: Seen; readonly trend: string }[];
  readonly signals: readonly Signal[];
}

/** Only the signals that are not ready (the ones that explain a state). */
const notReady = (c: ComponentVerdict): readonly Signal[] => c.signals.filter((s) => s.state !== "ready");

/** Builds the mail record from the report and the changes the machine made, or null when nothing changed (or only a first reading of a ready machine). */
// @satisfies 033-FR-005
export const changeOf = (report: ReadinessReport, changes: ReadonlyMap<Component, Change>, overallBefore: Seen | null): ReadinessChange | null => {
  const list: ComponentChange[] = [];
  for (const c of report.components) {
    const ch = changes.get(c.component);
    if (ch === undefined) continue;
    if (ch.from === null && ch.to === "ready") continue;
    list.push({ component: c.component, from: ch.from, to: ch.to, signals: notReady(c) });
  }
  if (list.length === 0) return null;
  const worse = list.some((x) => x.from === null || x.from === "unknown" ? x.to !== "ready" : rank(x.to) > (isState(x.from) ? rank(x.from) : 0));
  return { recordVersion: READINESS_CHANGE_VERSION, at: report.at, direction: worse ? "worse" : "better", overall: { from: overallBefore, to: report.overall }, changes: list, current: report.components.map((c) => ({ component: c.component, state: c.state, trend: c.trend })), signals: report.components.flatMap(notReady) };
};

/** The subject label; a failed device says FAIL (the tone of a mail comes from its subject). */
export const changeLabel = (c: ReadinessChange): string => c.direction === "better" ? `${READINESS_BETTER_LABEL} ${c.overall.to}` : `${READINESS_WORSE_LABEL} ${String(c.overall.to).toUpperCase()}${c.overall.to === "failed" ? "" : " | WARN"}`;

export const changeText = (c: ReadinessChange): string => [
  `Readiness of this machine: ${c.overall.from ?? "first reading"} -> ${c.overall.to}.`,
  "", ...c.changes.map((x) => `${x.component}: ${x.from ?? "first reading"} -> ${x.to}${x.signals.filter((s) => s.component === x.component).length === 0 ? "" : `\n${x.signals.filter((s) => s.component === x.component).map((s) => `  - ${s.subject === "" ? "" : `${s.subject}: `}${s.note} (${s.state})`).join("\n")}`}`),
  "", `All components now: ${c.current.map((x) => `${x.component} ${x.state}${x.trend === "unknown" || x.trend === "steady" ? "" : ` (${x.trend})`}`).join(", ")}.`,
  "", "The machine-readable record is data.readiness of fleet-message.json; the same data is in the ledger (oat_readiness), in OpenTelemetry and in OSCAL.",
].join("\n");

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isSignal = (v: unknown): v is Signal => isObj(v) && typeof v["id"] === "string" && isComponent(v["component"]) && typeof v["subject"] === "string" && isState(v["state"]) && (v["value"] === null || typeof v["value"] === "number") && typeof v["unit"] === "string" && typeof v["note"] === "string";

export const parseReadinessChange = (v: unknown): Result<ReadinessChange, string> => {
  if (!isObj(v)) return err("readiness is not an object");
  if (v["recordVersion"] !== READINESS_CHANGE_VERSION) return err(`readiness.recordVersion ${String(v["recordVersion"])} is not understood`);
  const ov = v["overall"], ch = v["changes"], cur = v["current"], sg = v["signals"];
  if (typeof v["at"] !== "string") return err("readiness.at must be a string");
  if (v["direction"] !== "worse" && v["direction"] !== "better") return err("readiness.direction must be worse or better");
  if (!isObj(ov) || !(ov["from"] === null || isSeen(ov["from"])) || !isSeen(ov["to"])) return err("readiness.overall is wrong");
  if (!Array.isArray(ch) || !Array.isArray(cur) || !Array.isArray(sg)) return err("readiness.changes, current and signals must be lists");
  const changes: ComponentChange[] = [];
  for (const x of ch) { if (!isObj(x) || !isComponent(x["component"]) || !(x["from"] === null || isSeen(x["from"])) || !isState(x["to"]) || !Array.isArray(x["signals"]) || !x["signals"].every(isSignal)) return err("readiness.changes entry is wrong"); changes.push({ component: x["component"], from: x["from"], to: x["to"], signals: x["signals"] }); }
  const current: { component: Component; state: Seen; trend: string }[] = [];
  for (const x of cur) { if (!isObj(x) || !isComponent(x["component"]) || !isSeen(x["state"]) || !isTrend(x["trend"])) return err("readiness.current entry is wrong"); current.push({ component: x["component"], state: x["state"], trend: x["trend"] }); }
  if (!sg.every(isSignal)) return err("readiness.signals entry is wrong");
  return ok({ recordVersion: READINESS_CHANGE_VERSION, at: v["at"], direction: v["direction"], overall: { from: ov["from"], to: ov["to"] }, changes, current, signals: sg });
};

const sigSchema: { readonly [k: string]: Json } = { type: "object", additionalProperties: false, required: ["id", "component", "subject", "state", "value", "unit", "note"], properties: { id: { type: "string" }, component: { enum: [...COMPONENTS] }, subject: { type: "string" }, state: { enum: [...STATES] }, value: { type: ["number", "null"] }, unit: { type: "string" }, note: { type: "string" } } };
const seen: Json = { enum: [...STATES, "unknown"] };
/** JSON Schema of `ReadinessChange`; the `readiness` property of `data` in fleet-message.schema.json. */
export const readinessChangeSchema: { readonly [k: string]: Json } = {
  type: "object", additionalProperties: false, required: ["recordVersion", "at", "direction", "overall", "changes", "current", "signals"],
  properties: {
    recordVersion: { const: READINESS_CHANGE_VERSION }, at: { type: "string" }, direction: { enum: ["worse", "better"] },
    overall: { type: "object", additionalProperties: false, required: ["from", "to"], properties: { from: { oneOf: [{ type: "null" }, seen] }, to: seen } },
    changes: { type: "array", items: { type: "object", additionalProperties: false, required: ["component", "from", "to", "signals"], properties: { component: { enum: [...COMPONENTS] }, from: { oneOf: [{ type: "null" }, seen] }, to: { enum: [...STATES] }, signals: { type: "array", items: sigSchema } } } },
    current: { type: "array", items: { type: "object", additionalProperties: false, required: ["component", "state", "trend"], properties: { component: { enum: [...COMPONENTS] }, state: seen, trend: { enum: ["rising", "steady", "falling", "unknown"] } } } },
    signals: { type: "array", items: sigSchema },
  },
};

/** The one line for the console and the SSH login (spec 033 FR-006). */
// @satisfies 033-FR-006
export const bannerLine = (r: ReadinessReport): string => {
  const parts = r.components.map((c) => `${c.component} ${c.state}${c.trend === "rising" ? " (rising)" : c.trend === "falling" && c.note !== undefined && c.note !== "" ? " (recovering)" : ""}`);
  const worst = r.components.filter((c) => c.state !== "ready" && c.state !== "unknown").map((c) => c.signals.filter((s) => s.state === c.state)[0]?.note ?? c.note).filter((x): x is string => x !== undefined && x !== "");
  return `device-ops readiness: ${r.overall.toUpperCase()} as of ${r.at.slice(0, 16)}Z | ${parts.join(" | ")}${worst.length === 0 ? "" : ` | because: ${worst.slice(0, 2).join("; ")}`}${r.jobs === undefined || jobsLine(r.jobs) === "" ? "" : ` | ${jobsLine(r.jobs)}`}\n`;
};

const NUM: Readonly<Record<State, number>> = { ready: 0, degraded: 1, "at-risk": 2, failed: 3 };
export const stateNumber = (s: Seen): number => (s === "unknown" ? -1 : NUM[s]);

export interface Gauge { readonly name: string; readonly value: number; readonly attrs: { readonly [k: string]: string | number }; readonly unit: string }
/** OpenTelemetry gauges of a report: the state of each component and of the device (0 ready to 3 failed, -1 unknown), and each signal's value. */
// @satisfies 033-FR-007
export const gaugesOf = (r: ReadinessReport): readonly Gauge[] => [
  { name: "device.readiness.state", value: stateNumber(r.overall), attrs: { component: "device" }, unit: "{state}" },
  ...(r.jobs ?? []).map((j): Gauge => ({ name: "device.readiness.job", value: j.fit === "fit" ? 0 : j.fit === "watch" ? 1 : j.fit === "unfit" ? 2 : -1, attrs: { job: j.name }, unit: "{fit}" })),
  ...r.components.map((c): Gauge => ({ name: "device.readiness.state", value: stateNumber(c.state), attrs: { component: c.component }, unit: "{state}" })),
  ...r.components.flatMap((c) => c.signals.flatMap((s): readonly Gauge[] => (s.value === null ? [] : [{ name: "device.readiness.signal", value: s.value, attrs: { component: s.component, signal: s.id, subject: s.subject, state: s.state }, unit: s.unit }]))),
];

/** An OSCAL assessment-results document, shaped after OSCAL 1.1: one observation per signal, one finding per component with a seen state, mapped to the NIST SP 800-53 control the component evidences. Not validated against the NIST schema here. */
export const oscalOf = (r: ReadinessReport, host: string, uuid: () => string = () => crypto.randomUUID()): { readonly [k: string]: Json } => {
  const obs: { readonly [k: string]: Json }[] = []; const findings: { readonly [k: string]: Json }[] = [];
  for (const c of r.components) {
    if (c.state === "unknown") continue;
    const ids: string[] = [];
    for (const s of c.signals) {
      const id = uuid(); ids.push(id);
      obs.push({ uuid: id, title: `${s.component} ${s.id}${s.subject === "" ? "" : ` ${s.subject}`}`, description: s.note, methods: ["TEST"], collected: r.at, props: [{ name: "state", value: s.state }, { name: "signal", value: s.id }, ...(s.value === null ? [] : [{ name: "value", value: String(s.value) }, { name: "unit", value: s.unit }])] });
    }
    findings.push({ uuid: uuid(), title: `${c.component} is ${c.state}`, description: c.signals.filter((s) => s.state !== "ready").map((s) => s.note).join("; ") || `${c.component}: every signal is ready`, target: { type: "objective-id", "target-id": `${NIST_OF[c.component]}_obj`, status: { state: c.state === "ready" ? "satisfied" : "not-satisfied", reason: c.state === "ready" ? "pass" : "fail" } }, props: [{ name: "readiness-state", value: c.state }, { name: "trend", value: c.trend }], "related-observations": ids.map((o) => ({ "observation-uuid": o })) });
  }
  return { "assessment-results": { uuid: uuid(), metadata: { title: `Operational readiness of ${host}`, "last-modified": r.at, version: "1", "oscal-version": "1.1.2", props: [{ name: "device-state", value: r.overall }] }, "import-ap": { href: "#device-ops-readiness" }, results: [{ uuid: uuid(), title: "Continuous operational readiness (CORS)", description: `Passive hardware readiness signals of ${host}.`, start: r.at, "reviewed-controls": { "control-selections": [{ "include-controls": [...new Set(Object.values(NIST_OF))].map((id) => ({ "control-id": id })) }] }, observations: obs, findings }] } };
};
