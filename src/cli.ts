#!/usr/bin/env bun
/** device-oat: device/hardware operational acceptance test controller. */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { assertNever } from "./core/result.ts";
import { defaultPaths } from "./core/paths.ts";
import { interrogate } from "./commands/interrogate.ts";
import { parseMailConf, send } from "./mail/mail.ts";
import { runTests } from "./commands/test.ts";
import { wipeTest } from "./commands/wipe-test.ts";
import { firstboot } from "./commands/firstboot.ts";
import { deliver } from "./mail/outbox.ts";
import { collectDisks } from "./collect/inventory.ts";
import { partitionArgs, planInstall } from "./install/plan.ts";

export type Command =
  | { readonly tag: "interrogate"; readonly email: boolean }
  | { readonly tag: "test"; readonly depth: "quick" | "standard" | "thorough" }
  | { readonly tag: "wipe-test"; readonly disk: string; readonly confirmSerial: string | null }
  | { readonly tag: "status" }
  | { readonly tag: "logs"; readonly follow: boolean }
  | { readonly tag: "firstboot" }
  | { readonly tag: "plan-install" }
  | { readonly tag: "notify"; readonly subject: string; readonly body: string }
  | { readonly tag: "report"; readonly runId: string | null }
  | { readonly tag: "paths" }
  | { readonly tag: "version" }
  | { readonly tag: "help" }
  | { readonly tag: "unknown"; readonly given: string };

export const parseArgs = (argv: readonly string[]): Command => {
  const [cmd, ...rest] = argv;
  const flag = (name: string): string | null => { const i = rest.indexOf(name); return i >= 0 ? (rest[i + 1] ?? null) : null; };
  switch (cmd) {
    case undefined: case "help": case "--help": case "-h": return { tag: "help" };
    case "version": case "--version": return { tag: "version" };
    case "interrogate": return { tag: "interrogate", email: !rest.includes("--no-email") };
    case "test": { const d = flag("--depth"); return { tag: "test", depth: d === "quick" || d === "thorough" ? d : "standard" }; }
    case "wipe-test": return { tag: "wipe-test", disk: rest[0] ?? "", confirmSerial: flag("--confirm") };
    case "status": return { tag: "status" };
    case "plan-install": return { tag: "plan-install" };
    case "notify": return { tag: "notify", subject: rest[0] ?? "(no subject)", body: rest[1] ?? "" };
    case "logs": return { tag: "logs", follow: rest.includes("-f") };
    case "firstboot": return { tag: "firstboot" };
    case "report": return { tag: "report", runId: rest[0] ?? null };
    case "paths": return { tag: "paths" };
    default: return { tag: "unknown", given: cmd };
  }
};

const HELP = `device-oat: device/hardware operational acceptance test controller

  device-oat interrogate [--no-email]   read-only inventory and health check; safe on a machine in service
  device-oat test [--depth quick|standard|thorough]   memory, CPU and disk read tests with heat protection
  device-oat wipe-test <disk> --confirm <serial>      destructive wipe and surface test of a non-system disk (in progress)
  device-oat status                     the latest run, in brief
  device-oat logs [-f]                  messages from the controller and collector (live with -f)
  device-oat report [run-id]            print a saved report
  device-oat paths                      where configuration, code and state live
`;

const latestRun = (runs: string): string | null => { try { return readdirSync(runs).sort().at(-1) ?? null; } catch { return null; } };

export const main = async (argv: readonly string[]): Promise<number> => {
  const cmd = parseArgs(argv);
  const paths = defaultPaths();
  switch (cmd.tag) {
    case "help": console.log(HELP); return 0;
    case "version": console.log("device-oat 0.1.0"); return 0;
    case "unknown": console.error(`unknown command: ${cmd.given}\n\n${HELP}`); return 2;
    case "paths": console.log(JSON.stringify(paths, null, 2)); return 0;
    case "interrogate": {
      const res = await interrogate(paths, { telemetryEndpoint: "http://127.0.0.1:4318", tjmax: null });
      console.log(res.text);
      if (cmd.email && existsSync(paths.mailConf)) {
        const cfg = parseMailConf(await Bun.file(paths.mailConf).text());
        if (cfg.tag === "ok") { const s = await send(cfg.value, `interrogation ${res.runId}`, res.text); console.log(s.tag === "ok" ? s.value : `email failed: ${s.error.why}`); }
        else console.log(`email not sent: ${cfg.error.why}`);
      }
      return 0;
    }
    case "report": {
      const id = cmd.runId ?? latestRun(paths.runs);
      const f = id === null ? null : join(paths.runs, id, "report.txt");
      if (f === null || !existsSync(f)) { console.error("no report found"); return 1; }
      console.log(await Bun.file(f).text()); return 0;
    }
    case "status": {
      const id = latestRun(paths.runs);
      console.log(id === null ? "no runs yet" : `latest run: ${id}  (device-oat report ${id})`); return 0;
    }
    case "test": { const r = await runTests(paths, { depth: cmd.depth, telemetryEndpoint: "http://127.0.0.1:4318", tjmax: null, email: true }); return r.verdict === "retire" ? 1 : 0; }
    case "wipe-test": return wipeTest(paths, cmd.disk, cmd.confirmSerial, "standard");
    case "firstboot": return firstboot(paths, "http://127.0.0.1:4318");
    case "notify": {
      const mail = await Bun.file(paths.mailConf).text().then((t) => { const c = parseMailConf(t); return c.tag === "ok" ? c.value : null; }).catch(() => null);
      const sent = await deliver(paths.var, mail, cmd.subject, cmd.body, (m) => console.log(m), mail !== null);
      return sent ? 0 : 1;
    }
    case "plan-install": {
      const disks = await collectDisks();
      const hasOs = (d: { path: string }): boolean => Bun.spawnSync(["sh", "-c", `lsblk -nr -o FSTYPE,LABEL ${d.path} | grep -qE '^(ext4|btrfs|xfs) '`]).exitCode === 0;
      const plan = planInstall(disks, hasOs);
      console.log(JSON.stringify(plan.tag === "install" ? { ...plan, sgdisk: partitionArgs(plan.disk.path, plan) } : plan));
      return 0;
    }
    case "logs": {
      const p = Bun.spawn(["journalctl", "-u", "device-oat-firstboot", "-u", "device-oat-otelcol", "--no-pager", ...(cmd.follow ? ["-f", "-n", "50"] : ["-n", "200"])], { stdout: "inherit", stderr: "inherit" });
      return p.exited;
    }
    default: return assertNever(cmd, "Command");
  }
};

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
