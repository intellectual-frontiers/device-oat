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
    test: async () => same(unitPath("fcr-heartbeat.service"), u.heartbeatService) && same(unitPath("fcr-heartbeat.timer"), u.heartbeatTimer) && (await enabled("fcr-heartbeat.timer")),
    set: async () => { mkdirSync(u.paths.state, { recursive: true }); put(unitPath("fcr-heartbeat.service"), u.heartbeatService); put(unitPath("fcr-heartbeat.timer"), u.heartbeatTimer); await systemctl("daemon-reload"); await systemctl("enable", "--now", "-q", "fcr-heartbeat.timer"); },
    undo: "systemctl disable --now fcr-heartbeat.timer; rm /etc/systemd/system/fcr-heartbeat.*",
  },
  {
    id: "F3", title: "boot ledger: how the previous boot ended, pstore saved",
    test: async () => same(unitPath("fcr-bootledger.service"), u.bootService) && (await enabled("fcr-bootledger.service")),
    set: async () => { put(unitPath("fcr-bootledger.service"), u.bootService); await systemctl("daemon-reload"); await systemctl("enable", "-q", "fcr-bootledger.service"); },
    undo: "systemctl disable fcr-bootledger.service; rm /etc/systemd/system/fcr-bootledger.service",
  },
  {
    id: "F4", title: "clean-stop marker written only by a commanded stop",
    test: async () => same(unitPath("fcr-cleanstop.service"), u.stopService) && (await enabled("fcr-cleanstop.service")),
    set: async () => { put(unitPath("fcr-cleanstop.service"), u.stopService); await systemctl("daemon-reload"); await systemctl("enable", "-q", "fcr-cleanstop.service"); await systemctl("start", "fcr-cleanstop.service"); },
    undo: "systemctl disable --now fcr-cleanstop.service; rm /etc/systemd/system/fcr-cleanstop.service",
  },
  {
    id: "F10", title: "opt-in: auditd rules (FCR_FORENSICS_AUDIT=1) and netconsole (NETCONSOLE_TARGET); both off is OK",
    test: async () => (optIn("FCR_FORENSICS_AUDIT") !== "1" || same(u.paths.audit, u.auditRules)) && ((optIn("NETCONSOLE_TARGET") ?? "") === "" || same(u.paths.netconsole, u.netconsole(optIn("NETCONSOLE_TARGET") ?? ""))),
    set: async () => {
      if (!existsSync(u.paths.env)) put(u.paths.env, u.optIns);
      if (optIn("FCR_FORENSICS_AUDIT") === "1") { put(u.paths.audit, u.auditRules); await sh("augenrules", "--load"); }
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
