// @satisfies 012-R1
/** A released machine boots like a regular Debian server: boot messages, a login prompt on tty1, a status line above it. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { run } from "../core/exec.ts";

export const grubDropIn = "/etc/default/grub.d/10-oat.cfg";
export const topUnit = "/etc/systemd/system/device-oat-top.service";
/** Units that own tty1 only while the stick runs or tests are on. Their Conflicts= stopped the login prompt even when a Condition skipped them. */
export const consoleUnits: readonly string[] = ["device-oat-top", "device-oat-installer", "device-oat-wipe", "device-oat-interrogate-live"];
/** The live-stick units: of no use on an installed disk. */
export const liveOnlyUnits: readonly string[] = ["device-oat-installer", "device-oat-wipe", "device-oat-interrogate-live"];
const QUIET = /\b(quiet|loglevel=0|systemd\.show_status=false|vt\.global_cursor_default=0|splash)\b/g;

/** Pure: the grub drop-in text without the kiosk options (quiet, loglevel=0, no status, hidden cursor); other options such as workarounds stay. */
export const normalCmdlineDropIn = (text: string): string => {
  const m = /^GRUB_CMDLINE_LINUX_DEFAULT="([^"]*)"/m.exec(text);
  const rest = (m?.[1] ?? "").replace(QUIET, "").replace(/\s+/g, " ").trim();
  return `GRUB_CMDLINE_LINUX_DEFAULT="${rest}"\n`;
};

/** Pure: the unit text without the line that stops the login prompt. */
export const unitWithoutGettyConflict = (unit: string): string => unit.split("\n").filter((l) => l.trim() !== "Conflicts=getty@tty1.service").join("\n");

/** Pure: the /etc/issue.d text agetty shows above the login prompt. It is plain text with the real address filled in by us:
 *  agetty escapes such as \\4 make agetty redraw the whole banner and prompt a second time when the network comes up (first with 127.0.1.1), so none are used. */
export const issueText = (verdict: string, host: string, address: string | null): string => `\nHost: ${host}    Address: ${address ?? "none yet (no network)"}\nTested by device-oat: ${verdict}.\nThis is now a normal machine. Report: device-oat report   Test again: sudo device-oat retest\n\n`;

/** Makes the installed machine boot normally from now on. Safe to run twice; returns what it changed. */
export const applyNormalBoot = async (): Promise<readonly string[]> => {
  const changed: string[] = [];
  try {
    if (existsSync(grubDropIn)) {
      const before = readFileSync(grubDropIn, "utf8"); const after = normalCmdlineDropIn(before);
      if (before !== after) { writeFileSync(grubDropIn, after); const g = await run("update-grub", [], { timeoutMs: 120_000 }); changed.push(g.tag === "ok" && g.value.code === 0 ? "boot messages are shown again (grub)" : "grub options changed but update-grub failed"); }
    }
    for (const name of consoleUnits) {
      const path = `/etc/systemd/system/${name}.service`;
      if (!existsSync(path)) continue;
      const before = readFileSync(path, "utf8"); const after = unitWithoutGettyConflict(before);
      if (before !== after) { writeFileSync(path, after); changed.push(`${name}: no longer stops the login prompt`); }
    }
    for (const name of liveOnlyUnits) { const r = await run("systemctl", ["disable", `${name}.service`], { timeoutMs: 30_000 }); if (r.tag === "ok" && r.value.code === 0 && /Removed|disabled/i.test(r.value.stderr + r.value.stdout)) changed.push(`${name} disabled (live stick only)`); }
    await run("systemctl", ["daemon-reload"], { timeoutMs: 30_000 });
    await run("systemctl", ["enable", "getty@tty1.service"], { timeoutMs: 30_000 });
    await run("systemctl", ["start", "getty@tty1.service"], { timeoutMs: 30_000 });
  } catch { /* best effort: the released marker alone keeps the screen off */ }
  return changed;
};
