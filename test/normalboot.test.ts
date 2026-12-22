import { expect, test } from "bun:test";
import { issueText, normalCmdlineDropIn, unitWithoutGettyConflict } from "../src/commands/normalboot.ts";

test("a released machine boots with messages: kiosk options are removed, workarounds stay (012-R1)", () => {
  expect(normalCmdlineDropIn('GRUB_CMDLINE_LINUX_DEFAULT="quiet loglevel=0 systemd.show_status=false vt.global_cursor_default=0 processor.max_cstate=1"\n')).toBe('GRUB_CMDLINE_LINUX_DEFAULT="processor.max_cstate=1"\n');
  expect(normalCmdlineDropIn('GRUB_CMDLINE_LINUX_DEFAULT="quiet loglevel=0 systemd.show_status=false vt.global_cursor_default=0"\n')).toBe('GRUB_CMDLINE_LINUX_DEFAULT=""\n');
  const once = normalCmdlineDropIn('GRUB_CMDLINE_LINUX_DEFAULT="quiet splash"\n');
  expect(normalCmdlineDropIn(once)).toBe(once);
});

test("the status screen unit no longer stops the login prompt", () => {
  const u = "[Unit]\nConflicts=getty@tty1.service\nBefore=getty@tty1.service\n[Service]\nExecStart=x\n";
  const r = unitWithoutGettyConflict(u);
  expect(r).not.toContain("Conflicts=getty@tty1.service");
  expect(r).toContain("Before=getty@tty1.service");
});

test("the login banner has the real address and no agetty escapes (they redraw the prompt when the network comes up)", () => {
  const t = issueText("REUSE", "box-01", "192.168.1.108");
  expect(t).toContain("Host: box-01    Address: 192.168.1.108");
  expect(t).toContain("REUSE");
  expect(t).not.toMatch(/\\[4-6nl]/);
  expect(t).not.toContain("127.0.1.1");
  expect(issueText("REUSE", "box-01", null)).toContain("none yet");
});

import { readFileSync } from "node:fs";
test("no unit that can be skipped on an installed disk may carry Conflicts=getty@tty1 (012-R1)", () => {
  for (const u of ["top", "installer", "wipe", "interrogate-live"]) {
    const text = readFileSync(`image/live/includes.chroot/etc/systemd/system/device-oat-${u}.service`, "utf8");
    expect(text).not.toContain("Conflicts=getty@tty1.service");
  }
  for (const u of ["installer", "wipe", "interrogate-live"]) expect(readFileSync(`image/live/includes.chroot/etc/systemd/system/device-oat-${u}.service`, "utf8")).toContain("ExecStartPre=-/bin/systemctl stop getty@tty1.service");
});
