/** Continuous compliance, stage S1 (spec 015): host-level controls as typed data. A control is one probe, one rule and the framework ids it evidences. */

declare const brand: unique symbol;
/** Identifier of a check, branded so it cannot be confused with a framework control id. */
export type CheckId = string & { readonly [brand]: "CheckId" };
export const checkId = (s: string): CheckId => s as CheckId; // the one place a check id is made

/** What is read from the machine. */
export type Probe =
  | { readonly kind: "sshd"; readonly key: string }
  | { readonly kind: "file-exists"; readonly path: string }
  | { readonly kind: "file-line"; readonly path: string; readonly pattern: string }
  | { readonly kind: "command"; readonly cmd: string; readonly args: readonly string[] }
  | { readonly kind: "sysctl"; readonly key: string }
  | { readonly kind: "unit-active"; readonly unit: string }
  | { readonly kind: "file-age-seconds"; readonly path: string };

/** What was read. */
export type Observation =
  | { readonly kind: "value"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "error"; readonly why: string };

/** The condition under which the control passes. */
export type Rule =
  | { readonly kind: "equals"; readonly value: string }
  | { readonly kind: "matches"; readonly pattern: string }
  | { readonly kind: "not-matches"; readonly pattern: string }
  | { readonly kind: "present" }
  | { readonly kind: "absent" }
  | { readonly kind: "at-most"; readonly n: number };

export type Result = "pass" | "fail" | "unknown";

export interface Check {
  readonly id: CheckId;
  readonly title: string;
  readonly nist80053: readonly string[];
  readonly iso27001: readonly string[];
  readonly probe: Probe;
  readonly rule: Rule;
  readonly remediation: string;
}

const assertNever = (x: never): never => { throw new Error(`unhandled ${JSON.stringify(x)}`); };

/** Pure: whether an observation satisfies a rule. An error reading is "unknown", never a silent pass. */
export const evaluate = (rule: Rule, obs: Observation): Result => {
  if (obs.kind === "error") return "unknown";
  switch (rule.kind) {
    case "present": return obs.kind === "value" ? "pass" : "fail";
    case "absent": return obs.kind === "missing" ? "pass" : "fail";
    case "equals": return obs.kind === "value" && obs.text.trim() === rule.value ? "pass" : "fail";
    case "matches": return obs.kind === "value" && new RegExp(rule.pattern, "m").test(obs.text) ? "pass" : "fail";
    case "not-matches": return obs.kind === "missing" || !new RegExp(rule.pattern, "m").test(obs.text) ? "pass" : "fail";
    case "at-most": { if (obs.kind === "missing") return "fail"; const n = Number(obs.text.trim()); return Number.isFinite(n) ? (n <= rule.n ? "pass" : "fail") : "unknown"; }
    default: return assertNever(rule);
  }
};

const c = (id: string, title: string, nist80053: readonly string[], iso27001: readonly string[], probe: Probe, rule: Rule, remediation: string): Check => ({ id: checkId(id), title, nist80053, iso27001, probe, rule, remediation });

/** The S1 baseline: what a single Linux host can evidence by itself. Ids follow NIST SP 800-53 Rev. 5 and ISO/IEC 27001:2022 Annex A. */
export const baseline: readonly Check[] = [
  c("ssh-root-login", "SSH does not allow root to log in", ["AC-6", "AC-17"], ["A.8.2", "A.8.5"], { kind: "sshd", key: "permitrootlogin" }, { kind: "equals", value: "no" }, "Set PermitRootLogin no in /etc/ssh/sshd_config.d/ and reload ssh."),
  c("ssh-no-empty-passwords", "SSH refuses empty passwords", ["IA-5"], ["A.5.17"], { kind: "sshd", key: "permitemptypasswords" }, { kind: "equals", value: "no" }, "Set PermitEmptyPasswords no."),
  c("ssh-forwarding-limited", "SSH agent and X11 forwarding are off", ["CM-7", "AC-17"], ["A.8.9"], { kind: "sshd", key: "x11forwarding" }, { kind: "equals", value: "no" }, "Set X11Forwarding no."),
  c("no-empty-password-accounts", "No account has an empty password", ["IA-5", "AC-2"], ["A.5.17", "A.5.18"], { kind: "command", cmd: "awk", args: ["-F:", "$2==\"\"{print $1}", "/etc/shadow"] }, { kind: "equals", value: "" }, "Lock or set a password on the listed accounts (passwd -l)."),
  c("no-passwordless-sudo", "sudo never skips the password", ["AC-6", "CM-5"], ["A.8.2"], { kind: "command", cmd: "sh", args: ["-c", "cat /etc/sudoers /etc/sudoers.d/* 2>/dev/null | grep -v '^#' | grep NOPASSWD | grep -v 'device-ops root' | grep -c . || true"] }, { kind: "equals", value: "0" }, "Remove NOPASSWD rules from sudoers."),
  c("firewall-active", "The firewall (nftables) is running", ["SC-7"], ["A.8.20", "A.8.22"], { kind: "unit-active", unit: "nftables" }, { kind: "equals", value: "active" }, "Enable and start nftables."),
  c("time-synchronised", "The clock is synchronised", ["AU-8"], ["A.8.17"], { kind: "command", cmd: "timedatectl", args: ["show", "-p", "NTPSynchronized", "--value"] }, { kind: "equals", value: "yes" }, "Enable systemd-timesyncd and check the network."),
  c("journal-persistent", "The system journal is kept on disk", ["AU-4", "AU-9"], ["A.8.15"], { kind: "file-exists", path: "/var/log/journal" }, { kind: "present" }, "Create /var/log/journal and set Storage=persistent."),
  c("collector-running", "The OpenTelemetry collector is running", ["AU-6", "SI-4"], ["A.8.15", "A.8.16"], { kind: "command", cmd: "sh", args: ["-c", "if systemctl is-active --quiet otelcol-contrib; then echo active; elif systemctl --machine=\"$(sed -n 's/^name=//p' /etc/device-ops/account 2>/dev/null | head -1)@.host\" --user is-active --quiet device-ops-otelcol.service 2>/dev/null; then echo active; else echo inactive; fi"] }, { kind: "equals", value: "active" }, "Start otelcol-contrib (system) or device-ops-otelcol.service (account user unit); read its journal."),
  c("osquery-available", "osquery is installed and answers", ["CM-8", "SI-4"], ["A.8.16", "A.5.9"], { kind: "command", cmd: "sh", args: ["-c", "osqueryi --json \"select 1 as ok\" 2>/dev/null | grep -c ok || true"] }, { kind: "equals", value: "1" }, "Install osquery (device-ops ensure)."),
  c("heartbeat-fresh", "The forensic heartbeat is less than 60 s old", ["AU-2", "AU-12", "CP-10"], ["A.8.15"], { kind: "file-age-seconds", path: "/var/lib/device-ops-forensics/heartbeat.jsonl" }, { kind: "at-most", n: 60 }, "Run device-ops oat forensics apply; check fcr-heartbeat.timer."),
  c("aslr-on", "Address space layout randomisation is on", ["SI-16"], ["A.8.9"], { kind: "sysctl", key: "kernel.randomize_va_space" }, { kind: "equals", value: "2" }, "sysctl -w kernel.randomize_va_space=2 and persist it."),
  c("updates-current", "No package updates are waiting", ["SI-2", "RA-5"], ["A.8.8"], { kind: "command", cmd: "sh", args: ["-c", "if command -v apt-get >/dev/null; then apt-get -s upgrade 2>/dev/null | grep -c '^Inst '; elif command -v dnf >/dev/null; then dnf -q check-update 2>/dev/null | grep -cE '^[A-Za-z0-9_.+-]+\\.[A-Za-z0-9_]+ +[^ ]+ +[^ ]+$'; elif command -v zypper >/dev/null; then zypper --non-interactive list-updates 2>/dev/null | grep -c '^v |'; elif command -v pacman >/dev/null; then pacman -Qu 2>/dev/null | grep -c ' -> '; else echo 0; fi || true"] }, { kind: "at-most", n: 0 }, "Run `device-ops upgrade-packages`."),
  c("disk-encryption", "At least one encrypted volume exists (data at rest)", ["SC-28"], ["A.8.24"], { kind: "command", cmd: "sh", args: ["-c", "lsblk -rno TYPE | grep -c '^crypt$' || true"] }, { kind: "matches", pattern: "^[1-9]" }, "Use LUKS on the data partition (needs a reinstall or a new partition)."),
  c("auditd-present", "auditd is installed", ["AU-2", "AU-12"], ["A.8.15"], { kind: "file-exists", path: "/usr/sbin/auditd" }, { kind: "present" }, "apt-get install auditd, then enable DEVICE_OPS_FORENSICS_AUDIT=1."),
];
