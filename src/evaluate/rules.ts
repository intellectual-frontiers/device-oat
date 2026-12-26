/** Verdict rules as SQL over the ledger. Each rule returns rows ONLY when something is wrong, so anyone can rerun it with `device-ops sql` or osqueryi. */
export interface Rule { readonly name: string; readonly severity: "fail" | "warn"; readonly why: string; readonly sql: (runId: string) => string }

const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;

export const RULES: readonly Rule[] = [
  { name: "failed-findings", severity: "fail", why: "the run recorded failures", sql: (r) => `select code, subject, message, trace_id from device_findings where run_id=${q(r)} and severity='fail'` },
  { name: "vanished-parts", severity: "fail", why: "fixed hardware seen before the burn-in was missing afterwards",
    sql: (r) => `select b.kind, b.component_id, b.detail from device_components b where b.run_id=${q(r)} and b.phase='before' and exists (select 1 from device_components x where x.run_id=b.run_id and x.phase='after') and b.kind in ('memory','pci','disk','nic') and not exists (select 1 from device_components a where a.run_id=b.run_id and a.phase='after' and a.kind=b.kind and a.component_id=b.component_id)` },
  { name: "flight-gap", severity: "fail", why: "the flight recorder stopped for over a minute: the machine froze or lost power during the run",
    sql: (r) => `select prev as last_seen, at as resumed, round((julianday(at)-julianday(prev))*86400) as gap_s from (select at, lag(at) over (order by id) as prev from device_flight where run_id=${q(r)}) where prev is not null and (julianday(at)-julianday(prev))*86400 > 60` },
  { name: "device-count-dropped", severity: "fail", why: "the live device count fell during the run",
    sql: (r) => `select min(devices) as lowest, max(devices) as highest from device_flight where run_id=${q(r)} having min(devices) < max(devices)` },
  { name: "unfinished-run", severity: "fail", why: "the run never finished and its flight recorder went silent: the machine froze, crashed or lost power",
    sql: (r) => `select run_id, started_at, (select max(at) from device_flight f where f.run_id=device_runs.run_id) as last_seen from device_runs where run_id=${q(r)} and finished_at is null and coalesce((select max(at) from device_flight f where f.run_id=device_runs.run_id), started_at) < strftime('%Y-%m-%dT%H:%M:%fZ','now','-60 seconds')` },
  { name: "hot", severity: "warn", why: "the CPU reached 90 C or more", sql: (r) => `select max(cpu_c) as peak_c from device_flight where run_id=${q(r)} having max(cpu_c) >= 90` },
  { name: "mail-rejected", severity: "warn", why: "the mail service rejected a message", sql: () => `select at, subject from device_emails where status='rejected'` },
];
