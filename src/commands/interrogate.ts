/** `device-oat interrogate`: the safe, read-only inventory + health check. Never erases or writes to a disk. */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { celsius, newRunId, type RunId } from "../core/brand.ts";
import { type Paths } from "../core/paths.ts";
import { collectDisks, collectInventory } from "../collect/inventory.ts";
import { readSmart } from "../collect/smart.ts";
import { run } from "../core/exec.ts";
import type { DiskEvidence, Evidence, KernelHealth, ThermalSummary } from "../domain/types.ts";
import { evaluate } from "../evaluate/verdict.ts";
import { makeTelemetry } from "../otel/emit.ts";
import { cpuSensors, cpuTjmax, driveSensors, hottest, throttleCount } from "../thermal/sensors.ts";
import { limitsFromTjmax } from "../thermal/policy.ts";
import { renderReport } from "./render.ts";

export const kernelHealth = async (): Promise<KernelHealth> => {
  const r = await run("dmesg", [], { timeoutMs: 10_000 });
  if (r.tag === "err") return { errorLines: 0, machineChecks: 0 };
  const real = r.value.stdout.split("\n").filter((l) =>
    /I\/O error|Buffer I\/O|ata[0-9.]+: (failed|exception)|nvme[0-9]+.*(timeout|reset controller)|EDAC.*(error|uncorrect)|mce: \[Hardware Error\]|Hardware Error/i.test(l) &&
    !/dev (sr|loop|fd|zram|ram)[0-9]*|hard resetting|EDAC (MC[0-9]*: )?Ver|giving out|no error/i.test(l));
  return { errorLines: real.length, machineChecks: r.value.stdout.split("\n").filter((l) => /Machine check|mce: \[Hardware Error\]/i.test(l)).length };
};

export const snapshotThermal = (cpuModel: string, tjmaxSetting: number | null): ThermalSummary | null => {
  const cs = cpuSensors(), ds = driveSensors();
  const now = hottest(cs);
  const tj = cpuTjmax(tjmaxSetting, cs, cpuModel);
  const lim = limitsFromTjmax(tj.tjmax);
  const drv = hottest(ds);
  return { tjmax: lim.tjmax, tjmaxSource: tj.source, pauseLimit: lim.pause, abortLimit: lim.abort, peak: now?.value ?? celsius(0), peakSensor: now?.sensor ?? "none", pauses: 0, aborted: false, driveMax: drv?.value ?? null, driveLimit: celsius(70), throttleEvents: throttleCount() };
};

export interface InterrogateResult { readonly runId: RunId; readonly dir: string; readonly text: string }

export const interrogate = async (paths: Paths, opts: { readonly telemetryEndpoint: string; readonly tjmax: number | null }): Promise<InterrogateResult> => {
  const runId = newRunId();
  const dir = join(paths.runs, runId);
  mkdirSync(dir, { recursive: true });
  const inventory = await collectInventory();
  const t = makeTelemetry({ endpoint: opts.telemetryEndpoint, spoolPath: join(paths.otel, "spool.jsonl"), machineId: inventory.machineId, runId });
  return t.span("interrogate", { "device.oat.kind": "interrogate" }, async () => {
    await t.log("INFO", "interrogation started", { machine: inventory.machineId });
    const ids = await collectDisks();
    const disks: DiskEvidence[] = [];
    for (const d of ids) {
      const smart = await t.span("disk.smart", { disk: d.name }, () => readSmart(d.path));
      disks.push({ identity: d, smart, surface: { tag: "not-run", why: "interrogate is read-only" }, eraseMethod: null });
      if (smart.tag === "available") {
        if (smart.temperature !== null) await t.gauge("disk.temperature", smart.temperature, { disk: d.name }, "Cel");
        if (smart.wearPercent !== null) await t.gauge("disk.wear.percent", smart.wearPercent, { disk: d.name }, "%");
      }
    }
    const thermal = snapshotThermal(inventory.cpu.model, opts.tjmax);
    if (thermal !== null) await t.gauge("cpu.temperature", thermal.peak, { sensor: thermal.peakSensor }, "Cel");
    const evidence: Evidence = {
      runId, scope: "interrogate", inventory, disks,
      memory: { tag: "not-run", why: "interrogate is read-only; use `device-oat test`" },
      cpu: { tag: "not-run", why: "interrogate is read-only; use `device-oat test`" },
      thermal, kernel: await kernelHealth(), installOk: null,
    };
    const report = evaluate(evidence);
    const text = renderReport(report);
    await Bun.write(join(dir, "report.json"), JSON.stringify(report, null, 2));
    await Bun.write(join(dir, "report.txt"), `${text}\n`);
    await t.log("INFO", "interrogation finished", { verdict: report.verdict.tag, run: runId });
    return { runId, dir, text };
  });
};
