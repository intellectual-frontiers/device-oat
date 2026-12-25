/**
 * `device-ops oat readiness-drill` (spec 033 FR-021): proves that the alarm path of this machine works by raising a synthetic fault through the same code a real one takes, in a scratch folder (the real state, history and ledger are not touched): the state machine confirms it, the banner says it, the ledger holds it, the mail is made and sent, and the OSCAL document has a finding for it. A drill is never mistaken for a real fault: its mail says DRILL.
 *
 * @module
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Paths } from "../core/paths.ts";
import { openLedger, querySql } from "../ledger/ledger.ts";
import { judgeFacts } from "../readiness/judge.ts";
import { type Facts } from "../readiness/model.ts";
import { bannerLine, changeOf, changeText, oscalOf } from "../readiness/report.ts";
import { appendHistory, readHistory } from "../readiness/store.ts";
import { advance } from "./readiness.ts";
import { sendNotice } from "./notice.ts";

/** A machine with the fault of Venus: 67 unsafe shutdowns in 74 power cycles and an unclean boot. */
export const drillFacts = (at: string): Facts => ({
  recordVersion: 1, at, bootId: "drill",
  drives: [{ id: "drill0", smartOk: true, wearPct: 3, spare: 100, spareThreshold: 10, criticalWarning: 0, mediaErrors: 0, unsafeShutdowns: 67, powerCycles: 74, powerOnHours: 900, reallocated: 0, pending: 0, uncorrectable: 0, crcErrors: 0, tempC: 40 }],
  rootReadOnly: false, rootFreePct: 60, edacCorrected: 0, edacUncorrected: 0, mceLines14d: 0, oomKills: 0, psi: null, cpuTempC: null, cpuTjmaxC: null, throttleCount: null, nics: [], ntpSynced: true, failedUnits: 0, taint: 0, firmwareErrors14d: 0, bootsSeen14d: 3, uncleanBoots14d: 1,
});

export interface DrillResult { readonly steps: readonly { readonly step: string; readonly ok: boolean; readonly detail: string }[]; readonly ok: boolean }

// @satisfies 033-FR-021
export const readinessDrill = async (paths: Paths, mail: boolean): Promise<DrillResult> => {
  const dir = mkdtempSync(join(tmpdir(), "readiness-drill-"));
  const steps: { step: string; ok: boolean; detail: string }[] = [];
  const note = (step: string, ok: boolean, detail: string): void => { steps.push({ step, ok, detail }); };
  try {
    const now = drillFacts(new Date().toISOString());
    const report = judgeFacts(now, []);
    note("judge", report.overall === "at-risk", `the synthetic fault is judged ${report.overall}`);
    const { tracked, changes, overall } = advance(report, {});
    const stood = { ...report, overall, components: report.components.map((c) => ({ ...c, state: tracked[c.component]?.state ?? c.state })) };
    note("state machine", overall === "at-risk" && changes.has("power"), `the state machine confirmed power ${tracked["power"]?.state ?? "?"}`);
    note("banner", bannerLine(stood).includes("AT-RISK"), bannerLine(stood).trim().slice(0, 120));
    appendHistory(dir, now); note("history", readHistory(dir).length === 1, "the reading was kept and read back");
    const led = openLedger(join(dir, "ledger.db"));
    try { led.setReadiness([{ component: "power", state: "at-risk", since: now.at, observedAt: now.at, trend: "unknown", signalsJson: "[]", evidence: "drill" }]); } finally { led.close(); }
    note("ledger", querySql(join(dir, "ledger.db"), "SELECT component FROM oat_readiness_attention").length === 1, "oat_readiness_attention listed the fault");
    const doc = JSON.stringify(oscalOf(stood, "drill"));
    note("oscal", doc.includes("pe-11") && doc.includes("power is at-risk"), "the OSCAL document has a finding for power (pe-11)");
    const change = changeOf(stood, changes, null);
    note("mail record", change !== null && change.direction === "worse", change === null ? "no change was made" : changeText(change).split("\n")[0] ?? "");
    if (mail) {
      try { await sendNotice(paths, "READINESS DRILL | OK", "This is a drill of the readiness alarm path on this machine. No component is at fault: a synthetic power fault was raised in a scratch folder, and every output was made from it. Nothing needs doing.", { drill: true }); note("mail sent", true, "a drill mail was queued for the relay"); } catch (e) { note("mail sent", false, e instanceof Error ? e.message : "the mail could not be queued"); }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  return { steps, ok: steps.every((s) => s.ok) };
};
