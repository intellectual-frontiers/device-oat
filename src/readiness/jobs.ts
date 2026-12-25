/**
 * Job-fit readiness (spec 033 FR-018): the device state judged against the jobs the device is given. A job names the components it needs and the worst state it tolerates in each. Pure, apart from the one file reader.
 *
 * @module
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { err, ok, type Result } from "../core/result.ts";
import { type Component, type ReadinessReport, type Seen, type State, isComponent, isState, rank } from "./model.ts";

export const JOBS_FILE = "jobs.json";
export const JOBS_VERSION = 1;

/** A named job: for each component it needs, the worst state it can live with. */
export interface Job { readonly name: string; readonly needs: Readonly<Partial<Record<Component, State>>> }
export type Fit = "fit" | "watch" | "unfit" | "unknown";
export interface JobFit { readonly name: string; readonly fit: Fit; readonly because: readonly string[] }

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Reads the jobs file's JSON; the error names the job. */
export const parseJobs = (v: unknown): Result<readonly Job[], string> => {
  if (!isObj(v) || v["recordVersion"] !== JOBS_VERSION || !Array.isArray(v["jobs"])) return err(`jobs.json must be { recordVersion: ${JOBS_VERSION}, jobs: [...] }`);
  const jobs: Job[] = [];
  for (const j of v["jobs"]) {
    if (!isObj(j) || typeof j["name"] !== "string" || j["name"] === "" || !isObj(j["needs"])) return err("a job needs a name and a needs object");
    const needs: Partial<Record<Component, State>> = {};
    for (const [k, w] of Object.entries(j["needs"])) {
      if (!isComponent(k) || !isState(w)) return err(`job ${j["name"]}: needs.${k} must be a component with a state`);
      needs[k] = w;
    }
    if (Object.keys(needs).length === 0) return err(`job ${j["name"]} needs at least one component`);
    jobs.push({ name: j["name"], needs });
  }
  return ok(jobs);
};

/** The jobs file of a state folder; none where there is no file, and the error where it is wrong (a job list that cannot be read must be heard, not skipped). */
export const readJobs = (dir: string): Result<readonly Job[], string> => {
  let t: string; try { t = readFileSync(join(dir, JOBS_FILE), "utf8"); } catch { return ok([]); }
  try { return parseJobs(JSON.parse(t)); } catch { return err("jobs.json is not JSON"); }
};

/** Whether each job can be done: unfit where a needed component is worse than it tolerates, watch where it is within tolerance but rising, unknown where a needed component cannot be read. */
// @satisfies 033-FR-018
export const jobFits = (jobs: readonly Job[], r: ReadinessReport): readonly JobFit[] => jobs.map((j): JobFit => {
  const because: string[] = []; let unfit = false, watch = false, unknown = false;
  for (const [c, tolerated] of Object.entries(j.needs)) {
    if (!isComponent(c) || !isState(tolerated)) continue;
    const v = r.components.find((x) => x.component === c);
    const st: Seen = v?.state ?? "unknown";
    if (st === "unknown") { unknown = true; because.push(`${c} cannot be read`); continue; }
    if (rank(st) > rank(tolerated)) { unfit = true; because.push(`${c} is ${st}, the job tolerates ${tolerated}`); }
    else if (v?.trend === "rising" && rank(st) === rank(tolerated)) { watch = true; because.push(`${c} is ${st} and rising, at the limit the job tolerates`); }
  }
  return { name: j.name, fit: unfit ? "unfit" : watch ? "watch" : unknown ? "unknown" : "fit", because };
});

/** The banner's words for the jobs, empty where there are none. */
export const jobsLine = (fits: readonly JobFit[]): string => {
  if (fits.length === 0) return "";
  const bad = fits.filter((f) => f.fit !== "fit");
  return bad.length === 0 ? `jobs: all ${fits.length} fit` : `jobs: ${bad.map((f) => `${f.name} ${f.fit}`).join(", ")}`;
};
