import { ACCOUNT, BIN, HOME, ROOT_BIN } from "../update/sudoers.ts";

/**
 * The text of every file the setup puts on a machine, as values: a test compares them, and the setup writes them as they are.
 *
 * @module
 */

/** Where things live on the machine. */
export const paths = {
  state: "/var/lib/device-ops-forensics",
  units: "/etc/systemd/system",
  env: "/etc/device-ops/forensics.env",
  journald: "/etc/systemd/journald.conf.d/device-ops-forensics.conf",
  watchdog: "/etc/systemd/system.conf.d/device-ops-watchdog.conf",
  sshd: "/etc/ssh/sshd_config.d/device-ops-forensics.conf",
  audit: "/etc/audit/rules.d/device-ops-forensics.rules",
  netconsole: "/etc/modprobe.d/device-ops-netconsole.conf",
  netconsoleLoad: "/etc/modules-load.d/device-ops-netconsole.conf",
  account: "s-forensics",
} as const;

const lines = (...l: readonly string[]): string => `${l.join("\n")}\n`;
const run = (command: string): string => `${ROOT_BIN} oat forensics ${command}`;

/** The journal on disk, flushed every second, not rate limited. */
export const journald: string = lines("# device-ops forensics F1", "[Journal]", "Storage=persistent", "SyncIntervalSec=1s", "SystemMaxUse=500M", "RateLimitIntervalSec=0", "ForwardToSyslog=no");

/** The hardware watchdog, fed by systemd. */
export const watchdog: string = lines("# device-ops forensics F5", "[Manager]", "RuntimeWatchdogSec=30s", "RebootWatchdogSec=2min", "WatchdogDevice=/dev/watchdog");

/** One heartbeat. */
export const heartbeatService: string = lines("[Unit]", "Description=device-ops forensic heartbeat", "[Service]", "Type=oneshot", `ExecStart=${run("heartbeat")}`, "Nice=10", "IOSchedulingClass=idle");

/** Every ten seconds. */
export const heartbeatTimer: string = lines("[Unit]", "Description=device-ops forensic heartbeat every 10 s", "[Timer]", "OnBootSec=5", "OnUnitActiveSec=10", "AccuracySec=1s", "[Install]", "WantedBy=timers.target");

/** The boot ledger, once per boot, before most things start. */
export const bootService: string = lines("[Unit]", "Description=device-ops boot ledger (how did the previous boot end)", "After=local-fs.target network-online.target", "Wants=network-online.target", "[Service]", "Type=oneshot", `ExecStart=${run("boot")}`, "RemainAfterExit=yes", "[Install]", "WantedBy=multi-user.target");

/** The marker, written only when systemd stops it: that happens on a commanded shutdown, reboot or poweroff and never on a power cut. */
export const stopService: string = lines("[Unit]", "Description=device-ops clean-stop marker", "DefaultDependencies=no", "Before=shutdown.target umount.target final.target", "Conflicts=shutdown.target", "[Service]", "Type=oneshot", "RemainAfterExit=yes", "ExecStart=/bin/true", `ExecStop=${run("stop")}`, "[Install]", "WantedBy=sysinit.target");

/** The reader's account: key only, one fixed command, no tunnel, no terminal. */
export const sshd: string = lines("# device-ops forensics F9", `Match User ${paths.account}`, "  PasswordAuthentication no", "  AuthenticationMethods publickey", `  ForceCommand ${run("shell")}`, "  AllowTcpForwarding no", "  X11Forwarding no", "  PermitTTY no");

/** Opt-in: process starts, power settings and identity files, under keys. */
export const auditRules: string = lines("# device-ops forensics F10: process starts, power settings and identity files", "-a always,exit -F arch=b64 -S execve -k device_ops_exec", "-w /etc/systemd/logind.conf -p wa -k device_ops_power", "-w /run/systemd/shutdown -p wa -k device_ops_power", "-w /etc/passwd -p wa -k device_ops_identity", "-w /etc/sudoers -p wa -k device_ops_identity", "-w /etc/ssh/sshd_config -p wa -k device_ops_identity");

/** Opt-in: kernel messages over UDP, to `target` as netconsole writes it. */
export const netconsole = (target: string): string => lines("# device-ops forensics F10: kernel messages over UDP at a panic", `options netconsole netconsole=${target}`);

/** The opt-ins file, as first written. */
export const optIns: string = lines("# device-ops forensics opt-ins (F10). DEVICE_OPS_FORENSICS_AUDIT=1 turns on auditd rules.", "# NETCONSOLE_TARGET=6665@10.0.0.2/eth0,6666@10.0.0.9/aa:bb:cc:dd:ee:ff sends kernel messages over UDP.", "DEVICE_OPS_FORENSICS_AUDIT=0");

/** The commands the reader may ask for, and what each runs. */
export const readerCommands = ["status", "ledger", "beats", "osq", "journal", "bundle"] as const;
export type ReaderCommand = (typeof readerCommands)[number];
export const isReaderCommand = (s: string): s is ReaderCommand => readerCommands.some((c) => c === s);

/** Compliance evidence collected by root (it reads sshd settings and password ageing), then put into the account's ledger so SQL can ask for it. */
export const complyService: string = lines("[Unit]", "Description=device-ops compliance evidence (checks, osquery snapshots for SOC 2)", "[Service]", "Type=oneshot", `ExecStart=${ROOT_BIN} oat comply`, `ExecStartPost=/usr/sbin/runuser -u ${ACCOUNT} -- env HOME=${HOME} ${BIN} oat comply-ingest`, "Nice=10", "IOSchedulingClass=idle");

/** Daily, and ten minutes after boot, so a box that is switched off at night still collects. */
export const complyTimer: string = lines("[Unit]", "Description=device-ops compliance evidence, daily", "[Timer]", "OnBootSec=10min", "OnCalendar=daily", "RandomizedDelaySec=1h", "Persistent=true", "[Install]", "WantedBy=timers.target");
