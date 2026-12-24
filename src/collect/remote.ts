/** Can this machine be managed remotely? A machine that cannot be reached over the network is useless in service, so it fails triage. */
import { ACCOUNT } from "../update/sudoers.ts";
import { existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { run } from "../core/exec.ts";
import { type Finding } from "../domain/types.ts";

export interface RemoteFacts {
  readonly sshListening: boolean; readonly hasAddress: boolean; readonly hasRoute: boolean; readonly dnsWorks: boolean;
  readonly firewallActive: boolean; readonly firewallAllowsSsh: boolean; readonly mailDelivered: boolean; readonly clockSynced: boolean;
  readonly collectorUp: boolean; readonly metricsUp: boolean; readonly watchAccount: boolean;
  readonly remoteLoginSeen: boolean;   // a successful SSH login (key as the device-ops account, or snshah) is in the journal
  readonly hardwareWatchdog: boolean;
}

/** Pure: facts in, findings out (tested). Fail = cannot be managed; warn = manageable but degraded. */
export const assessRemote = (x: RemoteFacts): readonly Finding[] => {
  const m = { tag: "machine" } as const;
  const out: Finding[] = [];
  const fail = (msg: string): void => { out.push({ severity: "fail", code: "not-remotely-manageable", message: msg, subject: m }); };
  const warn = (msg: string): void => { out.push({ severity: "warn", code: "remote-degraded", message: msg, subject: m }); };
  if (!x.hasAddress) fail("no IPv4 address: the machine cannot be reached over the network (cable, switch port or DHCP)");
  else if (!x.hasRoute) fail("no default route: the machine cannot send email or be reached from other networks");
  if (!x.sshListening) fail("nothing listens on SSH (port 22): the machine cannot be managed remotely");
  if (x.firewallActive && !x.firewallAllowsSsh) fail("the firewall is active but does not allow SSH from private networks");
  else if (!x.firewallActive) warn("no firewall is active: SSH and every other service is open to the whole network (a setup step, not a hardware fault)");
  if (!x.dnsWorks) fail("name resolution (DNS) does not work: email and updates cannot work");
  if (!x.mailDelivered) fail("no email has been delivered from this machine: the owner cannot be told anything");
  if (!x.clockSynced) warn("the clock is not synchronised: logs and mail timestamps may be wrong");
  if (!x.collectorUp) warn("the local OpenTelemetry collector does not answer on 127.0.0.1:4318");
  if (!x.metricsUp) warn("metrics are not served on port 9464");
  if (!x.watchAccount) warn(`no watch account (${ACCOUNT}): only the human login can watch this machine`);
  if (!x.remoteLoginSeen) warn(`REMOTE ACCESS NOT PROVEN: nobody has logged in over SSH from another computer yet. Log in once (ssh ${ACCOUNT}@<address> device-ops oat status) and run \`device-ops oat test\` or wait for the next check to clear this.`);
  if (!x.hardwareWatchdog) warn("no hardware watchdog: a frozen machine will not restart itself");
  return out;
};

const listening = async (port: number): Promise<boolean> => { const r = await run("ss", ["-H", "-ltn", `sport = :${port}`], { timeoutMs: 5000 }); return r.tag === "ok" && r.value.stdout.trim() !== ""; };
const ok = async (cmd: string, args: readonly string[]): Promise<boolean> => (await run(cmd, args, { timeoutMs: 8000 })).tag === "ok";

const accountExists = async (): Promise<boolean> => (await run("getent", ["passwd", ACCOUNT], { timeoutMs: 5000 })).tag === "ok";
/** A remote login is in the login records (`last`, readable without root) or in the ssh journal (when this run may read it). */
const loginSeen = async (): Promise<boolean> => {
  const l = await run("last", ["-w", "-n", "300"], { timeoutMs: 10_000 });
  if (l.tag === "ok" && l.value.stdout.split("\n").some((x) => /\bpts\/\d+\s+\S*\d+\.\d+\.\d+\.\d+/.test(x))) return true;
  const r = await run("journalctl", ["-u", "ssh", "--no-pager", "-o", "cat", "--since", "-30d"], { timeoutMs: 15_000 });
  return r.tag === "ok" && new RegExp(`Accepted (publickey|password|keyboard-interactive/pam) for (${ACCOUNT}|snshah) from`).test(r.value.stdout);
};

export const gatherRemote = async (mailSent: boolean): Promise<RemoteFacts> => {
  const hasAddress = Object.values(networkInterfaces()).flatMap((l) => l ?? []).some((a) => !a.internal && a.family === "IPv4");
  const route = await run("ip", ["-4", "route", "show", "default"], { timeoutMs: 5000 });
  const nft = await run("nft", ["list", "ruleset"], { timeoutMs: 5000 });
  const clock = await run("timedatectl", ["show", "-p", "NTPSynchronized", "--value"], { timeoutMs: 5000 });
  const metrics = await fetch("http://127.0.0.1:9464/metrics", { signal: AbortSignal.timeout(4000) }).then((r) => r.ok).catch(() => false);
  return {
    sshListening: await listening(22), hasAddress, hasRoute: route.tag === "ok" && route.value.stdout.trim() !== "",
    dnsWorks: await ok("getent", ["hosts", "github.com"]), firewallActive: nft.tag === "ok" && /\btable\b/.test(nft.value.stdout), firewallAllowsSsh: nft.tag === "ok" ? /dport 22\b/.test(nft.value.stdout) : false,
    mailDelivered: mailSent, clockSynced: clock.tag === "ok" && clock.value.stdout.trim() === "yes",
    remoteLoginSeen: await loginSeen(), hardwareWatchdog: existsSync("/dev/watchdog"),
    collectorUp: await listening(4318), metricsUp: metrics, watchAccount: await accountExists(),
  };
};
