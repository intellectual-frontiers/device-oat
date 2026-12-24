/**
 * The steps of the setup: each says what is wanted, tests it, sets it and says how to undo it. Check mode runs only the tests.
 *
 * @module
 */
import { $ } from "bun";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import * as u from "./units.ts";

/** One step. `set` is undefined for a step that can only be checked. */
export type Step = { readonly id: string; readonly title: string; readonly test: () => Promise<boolean>; readonly set: () => Promise<void>; readonly undo: string };

const read = (path: string): string | undefined => (existsSync(path) ? readFileSync(path, "utf8") : undefined);
const put = (path: string, text: string, mode = 0o644): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); chmodSync(path, mode); };
const same = (path: string, text: string): boolean => read(path) === text;
const sh = async (cmd: string, ...args: readonly string[]): Promise<boolean> => (await $`${cmd} ${args}`.nothrow().quiet()).exitCode === 0;
const systemdUp = (): boolean => existsSync("/run/systemd/system");
const systemctl = async (...args: readonly string[]): Promise<boolean> => !systemdUp() || (await sh("systemctl", ...args));
const unitPath = (name: string): string => `${u.paths.units}/${name}`;
const enabled = async (name: string): Promise<boolean> => !systemdUp() || (await sh("systemctl", "is-enabled", "-q", name));
const optIn = (key: string): string | undefined => read(u.paths.env)?.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1];

/** The steps, for the folder the files come from. */
export const steps = (): readonly Step[] => [
  {
    id: "F1", title: "journal on disk, flushed every second, 500 MB cap",
    test: async () => same(u.paths.journald, u.journald) && existsSync("/var/log/journal"),
    set: async () => { mkdirSync("/var/log/journal", { recursive: true }); put(u.paths.journald, u.journald); await systemctl("restart", "systemd-journald"); },
    undo: `rm ${u.paths.journald}; systemctl restart systemd-journald`,
  },
  {
    id: "F2", title: "heartbeat every 10 s into heartbeat.jsonl",
    test: async () => same(unitPath("device-ops-heartbeat.service"), u.heartbeatService) && same(unitPath("device-ops-heartbeat.timer"), u.heartbeatTimer) && (await enabled("device-ops-heartbeat.timer")),
    set: async () => { mkdirSync(u.paths.state, { recursive: true }); put(unitPath("device-ops-heartbeat.service"), u.heartbeatService); put(unitPath("device-ops-heartbeat.timer"), u.heartbeatTimer); await systemctl("daemon-reload"); await systemctl("enable", "--now", "-q", "device-ops-heartbeat.timer"); },
    undo: "systemctl disable --now device-ops-heartbeat.timer; rm /etc/systemd/system/device-ops-heartbeat.*",
  },
  {
    id: "F3", title: "boot ledger: how the previous boot ended, pstore saved",
    test: async () => same(unitPath("device-ops-bootledger.service"), u.bootService) && (await enabled("device-ops-bootledger.service")),
    set: async () => { put(unitPath("device-ops-bootledger.service"), u.bootService); await systemctl("daemon-reload"); await systemctl("enable", "-q", "device-ops-bootledger.service"); },
    undo: "systemctl disable device-ops-bootledger.service; rm /etc/systemd/system/device-ops-bootledger.service",
  },
  {
    id: "F4", title: "clean-stop marker written only by a commanded stop",
    test: async () => same(unitPath("device-ops-cleanstop.service"), u.stopService) && (await enabled("device-ops-cleanstop.service")),
    set: async () => { put(unitPath("device-ops-cleanstop.service"), u.stopService); await systemctl("daemon-reload"); await systemctl("enable", "-q", "device-ops-cleanstop.service"); await systemctl("start", "device-ops-cleanstop.service"); },
    undo: "systemctl disable --now device-ops-cleanstop.service; rm /etc/systemd/system/device-ops-cleanstop.service",
  },
  {
    id: "F5", title: "hardware watchdog fed by systemd (only where the machine has one)",
    test: async () => !existsSync("/dev/watchdog") || same(u.paths.watchdog, u.watchdog),
    set: async () => { if (existsSync("/dev/watchdog")) { put(u.paths.watchdog, u.watchdog); await systemctl("daemon-reexec"); } },
    undo: `rm ${u.paths.watchdog}; systemctl daemon-reexec`,
  },
  {
    id: "F11", title: "compliance evidence daily as root: checks and SOC 2 snapshots, put into the ledger",
    test: async () => same(unitPath("device-ops-comply-root.service"), u.complyService) && same(unitPath("device-ops-comply-root.timer"), u.complyTimer) && (await enabled("device-ops-comply-root.timer")),
    set: async () => { put(unitPath("device-ops-comply-root.service"), u.complyService); put(unitPath("device-ops-comply-root.timer"), u.complyTimer); await systemctl("daemon-reload"); await systemctl("enable", "--now", "-q", "device-ops-comply-root.timer"); await systemctl("start", "--no-block", "device-ops-comply-root.service"); },   // the first evidence is collected now, not tomorrow
    undo: "systemctl disable --now device-ops-comply-root.timer; rm /etc/systemd/system/device-ops-comply-root.*",
  },
  {
    id: "F10", title: "opt-in: auditd rules (DEVICE_OPS_FORENSICS_AUDIT=1) and netconsole (NETCONSOLE_TARGET); both off is OK",
    test: async () => (optIn("DEVICE_OPS_FORENSICS_AUDIT") !== "1" || same(u.paths.audit, u.auditRules)) && ((optIn("NETCONSOLE_TARGET") ?? "") === "" || same(u.paths.netconsole, u.netconsole(optIn("NETCONSOLE_TARGET") ?? ""))),
    set: async () => {
      if (!existsSync(u.paths.env)) put(u.paths.env, u.optIns);
      if (optIn("DEVICE_OPS_FORENSICS_AUDIT") === "1") { put(u.paths.audit, u.auditRules); await sh("augenrules", "--load"); }
      const target = optIn("NETCONSOLE_TARGET") ?? "";
      if (target !== "") { put(u.paths.netconsole, u.netconsole(target)); put(u.paths.netconsoleLoad, "netconsole\n"); }
    },
    undo: `rm ${u.paths.audit} ${u.paths.netconsole} ${u.paths.netconsoleLoad}; augenrules --load`,
  },
];

/** What a step run came to. */
export type Outcome = "OK" | "PLAN" | "CHANGED" | "FAILED";

/** Runs the steps; prints one line each; the exit code is 0 all OK, 2 planned, 1 failed. */
export const run = async (list: readonly Step[], apply: boolean, out: (line: string) => void): Promise<number> => {
  let code = 0;
  for (const s of list) {
    let outcome: Outcome;
    if (await s.test()) outcome = "OK";
    else if (!apply) { outcome = "PLAN"; if (code === 0) code = 2; }
    else {
      try { await s.set(); } catch { /* the test below says it */ }
      outcome = (await s.test()) ? "CHANGED" : "FAILED";
      if (outcome === "FAILED") code = 1;
    }
    out(`[${outcome.padEnd(7)}] ${s.id} ${s.title}`);
    if (outcome !== "OK") out(`          undo: ${s.undo}`);
  }
  return code;
};
