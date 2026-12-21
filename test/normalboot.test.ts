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

test("the login banner shows host name, address and the verdict", () => {
  const t = issueText("REUSE");
  expect(t).toContain("\\n");
  expect(t).toContain("\\4");
  expect(t).toContain("REUSE");
});
