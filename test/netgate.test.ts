import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const s = readFileSync("image/live/includes.chroot/usr/local/sbin/device-oat-installer", "utf8");

test("the installer gates on a working Internet and mail service before planning or erasing (018-FR-001)", () => {
  const gate = s.indexOf("NETGATE: nothing is erased");
  expect(gate).toBeGreaterThan(0);
  for (const later of ['"$OAT" plan-install', "sgdisk --zap-all", "wipefs -a", "mkfs.ext4"]) expect(s.indexOf(later)).toBeGreaterThan(gate);
});

test("the gate checks address, gateway, DNS, mirror and the mail service, and offers a typed override (018-FR-002)", () => {
  for (const part of ["NG_ADDR", "NG_GW", "NG_DNS", "NG_MIRROR", "NG_RELAY", "OFFLINE"]) expect(s).toContain(part);
  expect(s).toContain("read -r -t 3 ans");
});

test("the live stick starts a key-only read-only sshd and tells the address (019-FR-001, 019-FR-002)", () => {
  expect(s).toContain("99-live-watch.conf");
  expect(s).toContain("ForceCommand /usr/local/sbin/oat-watch-live");
  expect(s).toContain("PasswordAuthentication no");
  expect(s).toContain("live_ssh_text");
  expect(s.indexOf("99-live-watch.conf")).toBeLessThan(s.indexOf("NETGATE: nothing is erased"));
});
