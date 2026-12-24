// @satisfies 015-FR-001
// @satisfies 015-FR-002
/** Continuous compliance S1 (spec 015): run the baseline, snapshot osquery, write chained OpenTelemetry log records, verify the chain. */
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { $ } from "bun";
import { lsblkRows, machineFacts, sshdRows, writeMachineFacts, type Row } from "./extra.ts";
import { baseline, evaluateCheck, type Check, type Observation, type Probe, type Result } from "./controls.ts";
import { tlsDaysLeft } from "../install/tls.ts";

export const evidenceDir = "/var/lib/device-ops-forensics";
export const checksFile: string = `${evidenceDir}/compliance.jsonl`;
export const snapshotFile: string = `${evidenceDir}/osquery-snapshots.jsonl`;
const packFiles: readonly string[] = ["/opt/device-ops/osquery-compliance.pack.json", "/opt/device-ops/osquery-packages-deb.pack.json", "/opt/device-ops/osquery-packages-rpm.pack.json", "/opt/device-ops/osquery-soc2.pack.json"];

const assertNever = (x: never): never => { throw new Error(`unhandled ${JSON.stringify(x)}`); };
const text = async (cmd: string, args: readonly string[]): Promise<{ readonly code: number; readonly out: string }> => {
  const r = await $`${cmd} ${args}`.nothrow().quiet();
  return { code: r.exitCode, out: r.text().trim() };
};

/** Reads one probe. Never throws: a failure to read is an observation, not a pass. */
export const observe = async (p: Probe): Promise<Observation> => {
  try {
    switch (p.kind) {
      case "sshd": { const r = await text("sshd", ["-T"]); if (r.code !== 0) return { kind: "error", why: "sshd -T failed" }; const line = r.out.split("\n").find((l) => l.startsWith(`${p.key} `)); return line === undefined ? { kind: "missing" } : { kind: "value", text: line.slice(p.key.length + 1) }; }
      case "file-exists": return existsSync(p.path) ? { kind: "value", text: "exists" } : { kind: "missing" };
      case "file-line": { if (!existsSync(p.path)) return { kind: "missing" }; const l = readFileSync(p.path, "utf8").split("\n").find((x) => new RegExp(p.pattern).test(x)); return l === undefined ? { kind: "missing" } : { kind: "value", text: l }; }
      case "command": { const r = await text(p.cmd, p.args); return r.code === 0 ? { kind: "value", text: r.out } : { kind: "error", why: `${p.cmd} exit ${r.code}` }; }
      case "sysctl": { const r = await text("sysctl", ["-n", p.key]); return r.code === 0 ? { kind: "value", text: r.out } : { kind: "missing" }; }
      case "unit-active": { const r = await text("systemctl", ["is-active", p.unit]); return { kind: "value", text: r.out === "" ? "unknown" : r.out }; }
      case "file-age-seconds": return existsSync(p.path) ? { kind: "value", text: String(Math.round((Date.now() - statSync(p.path).mtimeMs) / 1000)) } : { kind: "missing" };
      case "tls-days-left": { const d = tlsDaysLeft(); return d === null ? { kind: "missing" } : { kind: "value", text: String(d) }; }
      default: return assertNever(p);
    }
  } catch (e: unknown) { return { kind: "error", why: e instanceof Error ? e.message : "unreadable" }; }
};

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const bootId = (): string => { try { return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(); } catch { return ""; } };

/** A record without its chain fields; the digest covers the previous digest plus this exact text. */
export interface Draft { readonly body: string; readonly severity: "INFO" | "WARN" | "ERROR"; readonly attributes: Readonly<Record<string, string | number | readonly string[]>> }

const lastDigest = (file: string): string => {
  if (!existsSync(file)) return "genesis";
  const last = readFileSync(file, "utf8").trimEnd().split("\n").at(-1) ?? "";
  try { const j: unknown = JSON.parse(last); if (typeof j === "object" && j !== null && "attributes" in j && typeof j.attributes === "object" && j.attributes !== null && "chain.digest" in j.attributes && typeof j.attributes["chain.digest"] === "string") return j.attributes["chain.digest"]; } catch { /* torn line: restart the chain visibly */ }
  return "genesis";
};

/** Pure: the exact line for a draft given the previous digest and time. */
export const chainLine = (d: Draft, prev: string, atS: number, host: string, boot: string): string => {
  const core = { timeUnixNano: `${Math.floor(atS)}000000000`, severityText: d.severity, body: d.body, resource: { "host.name": host, "boot.id": boot }, attributes: { ...d.attributes, "chain.prev": prev } };
  const digest = sha(prev + JSON.stringify(core));
  return JSON.stringify({ ...core, attributes: { ...core.attributes, "chain.digest": digest } });
};

/** Pure: whether every line's digest matches its content and its predecessor. Returns the first broken line number (1-based) or 0. */
export const firstBrokenLine = (lines: readonly string[]): number => {
  let prev = "genesis";
  for (const [i, l] of lines.entries()) {
    try {
      const j: unknown = JSON.parse(l);
      if (typeof j !== "object" || j === null || !("attributes" in j) || typeof j.attributes !== "object" || j.attributes === null) return i + 1;
      const { "chain.digest": digest, ...rest } = Object.fromEntries(Object.entries(j.attributes));
      if (typeof digest !== "string" || rest["chain.prev"] !== prev && !(i === 0)) return i + 1;
      const core = { ...Object.fromEntries(Object.entries(j).filter(([k]) => k !== "attributes")), attributes: rest };
      if (sha(String(rest["chain.prev"]) + JSON.stringify(core)) !== digest) return i + 1;
      prev = digest;
    } catch { return i + 1; }
  }
  return 0;
};

const append = (file: string, line: string): void => { mkdirSync(evidenceDir, { recursive: true }); appendFileSync(file, `${line}\n`); const fd = openSync(file, "r"); try { fsyncSync(fd); } finally { closeSync(fd); } };

export interface CheckResult { readonly check: Check; readonly result: Result; readonly evidence: string }

export const runBaseline = async (checks: readonly Check[] = baseline): Promise<readonly CheckResult[]> => {
  const out: CheckResult[] = [];
  const show = (o: Observation): string => (o.kind === "value" ? o.text : o.kind === "missing" ? "(not present)" : `(error: ${o.why})`);
  for (const check of checks) {
    const obs: Observation[] = []; for (const p of check.probes) obs.push(await observe(p.probe));
    out.push({ check, result: evaluateCheck(check, obs), evidence: obs.map(show).join(" | ").slice(0, 200) });
  }
  return out;
};

/** osquery snapshots for the compliance areas; skipped (and said so) when osqueryi is absent. */
const osquerySnapshots = async (runId: string, atS: number, host: string, boot: string): Promise<{ readonly queries: number; readonly digest: string }> => {
  if (Bun.which("osqueryi") === null) return { queries: 0, digest: "none" };
  const qs: [string, unknown][] = [];
  for (const file of packFiles.filter((f) => existsSync(f))) {
    const pack: unknown = JSON.parse(readFileSync(file, "utf8"));
    const discovery = typeof pack === "object" && pack !== null && "discovery" in pack && Array.isArray(pack.discovery) ? pack.discovery.filter((d): d is string => typeof d === "string") : [];
    let applies = true;
    for (const d of discovery) { const r = await text("osqueryi", ["--json", d]); const rows: unknown = r.code === 0 && r.out !== "" ? JSON.parse(r.out) : []; if (!Array.isArray(rows) || rows.length === 0) applies = false; }   // a pack applies where every discovery query finds a row, as in osquery
    if (applies && typeof pack === "object" && pack !== null && "queries" in pack && typeof pack.queries === "object" && pack.queries !== null) qs.push(...Object.entries(pack.queries));
  }
  if (qs.length === 0) return { queries: 0, digest: "none" };
  let n = 0; let acc = "";
  for (const [name, def] of qs) {
    const sql = typeof def === "object" && def !== null && "query" in def && typeof def.query === "string" ? def.query : "";
    if (sql === "") continue;
    const r = await text("osqueryi", ["--json", sql]);
    const rows: unknown = r.code === 0 ? JSON.parse(r.out === "" ? "[]" : r.out) : [];
    const list = Array.isArray(rows) ? rows.slice(0, 2000) : [];
    const line = JSON.stringify({ timeUnixNano: `${Math.floor(atS)}000000000`, severityText: "INFO", body: "osquery snapshot", resource: { "host.name": host, "boot.id": boot }, attributes: { event: "osquery.snapshot", query: name, "run.id": runId, rows: list.length, data: JSON.stringify(list) } });
    append(snapshotFile, line); acc += line; n += 1;
  }
  return { queries: n, digest: sha(acc) };
};

/** The evidence osquery cannot give: the layering of the disks, the SSH daemon's effective settings, the machine's identity. */
const extraSnapshots = async (runId: string, atS: number, host: string, boot: string): Promise<{ readonly queries: number; readonly digest: string }> => {
  writeMachineFacts();
  const lsblk = await text("lsblk", ["--json", "-b", "-o", "NAME,TYPE,FSTYPE,SIZE,MOUNTPOINT"]);
  const sshd = await text("sshd", ["-T"]);
  const sets: readonly (readonly [string, readonly Row[]])[] = [["block_device_layout", lsblk.code === 0 ? lsblkRows(lsblk.out) : []], ["sshd_effective_config", sshd.code === 0 ? sshdRows(sshd.out) : []], ["machine_facts", [machineFacts()]]];
  let acc = "";
  for (const [name, rows] of sets) {
    const line = JSON.stringify({ timeUnixNano: `${Math.floor(atS)}000000000`, severityText: "INFO", body: "snapshot", resource: { "host.name": host, "boot.id": boot }, attributes: { event: "osquery.snapshot", query: name, "run.id": runId, rows: rows.length, data: JSON.stringify(rows) } });
    append(snapshotFile, line); acc += line;
  }
  return { queries: sets.length, digest: sha(acc) };
};
const snapshots = async (runId: string, atS: number, host: string, boot: string): Promise<{ readonly queries: number; readonly digest: string }> => {
  const o = await osquerySnapshots(runId, atS, host, boot); const e = await extraSnapshots(runId, atS, host, boot);
  return { queries: o.queries + e.queries, digest: sha(o.digest + e.digest) };
};

export interface Summary { readonly runId: string; readonly pass: number; readonly fail: number; readonly unknown: number; readonly results: readonly CheckResult[]; readonly snapshotQueries: number }

/** One compliance run: every check as a chained record, the osquery snapshots, and a manifest record tying them together. */
export const comply = async (nowS: number = Date.now() / 1000): Promise<Summary> => {
  const host = hostname(); const boot = bootId(); const runId = `comply-${Math.floor(nowS)}`;
  const results = await runBaseline();
  let prev = lastDigest(checksFile);
  const put = (d: Draft): void => { const line = chainLine(d, prev, nowS, host, boot); append(checksFile, line); const j: unknown = JSON.parse(line); if (typeof j === "object" && j !== null && "attributes" in j && typeof j.attributes === "object" && j.attributes !== null && "chain.digest" in j.attributes && typeof j.attributes["chain.digest"] === "string") prev = j.attributes["chain.digest"]; };
  for (const r of results) put({ body: "compliance check", severity: r.result === "pass" ? "INFO" : r.result === "fail" ? "ERROR" : "WARN", attributes: { event: "compliance.check", "control.id": r.check.id, title: r.check.title, "control.nist80053": r.check.nist80053, "control.iso27001": r.check.iso27001, result: r.result, evidence: r.evidence, remediation: r.check.remediation, "run.id": runId } });
  const snap = await snapshots(runId, nowS, host, boot);
  const files = ["heartbeat.jsonl", "ledger.jsonl", "osquery-snapshots.jsonl"].map((f) => { const p = `${evidenceDir}/${f}`; return existsSync(p) ? `${f}:${statSync(p).size}:${sha(readFileSync(p, "utf8")).slice(0, 16)}` : `${f}:absent`; });
  const pass = results.filter((r) => r.result === "pass").length; const fail = results.filter((r) => r.result === "fail").length; const unknown = results.length - pass - fail;
  put({ body: "compliance manifest", severity: "INFO", attributes: { event: "compliance.manifest", "run.id": runId, checks: results.length, pass, fail, unknown, "osquery.queries": snap.queries, "osquery.digest": snap.digest, files } });
  return { runId, pass, fail, unknown, results, snapshotQueries: snap.queries };
};

/** Read-only view for the watching account: the latest run, the chain state and where the evidence lives. */
export const evidenceReport = (): string => {
  if (!existsSync(checksFile)) return "no compliance evidence yet: run `sudo device-ops oat comply` (it also runs daily)";
  const lines = readFileSync(checksFile, "utf8").split("\n").filter((l) => l !== "");
  const broken = firstBrokenLine(lines);
  const manifests = lines.filter((l) => l.includes('"compliance.manifest"'));
  const last = manifests.at(-1) ?? "";
  const checks = lines.filter((l) => l.includes('"compliance.check"')).slice(-baseline.length).map((l) => { try { const j: unknown = JSON.parse(l); if (typeof j === "object" && j !== null && "attributes" in j && typeof j.attributes === "object" && j.attributes !== null) { const a = Object.fromEntries(Object.entries(j.attributes)); return `${String(a["result"]).toUpperCase().padEnd(7)} ${String(a["control.id"]).padEnd(28)} NIST ${JSON.stringify(a["control.nist80053"])} ISO ${JSON.stringify(a["control.iso27001"])}  ${String(a["evidence"])}`; } } catch { /* skip */ } return l; });
  return [`evidence in ${evidenceDir}: ${lines.length} chained records, chain ${broken === 0 ? "INTACT" : `BROKEN at line ${broken}`}`, `latest manifest: ${last.slice(0, 400)}`, "", ...checks].join("\n");
};
