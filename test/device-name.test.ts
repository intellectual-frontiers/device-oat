import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const script = new URL("../lib/deploy/debian-stick/device-name.sh", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const nameOf = async (dmi: Record<string, string>): Promise<string> => {
  const dir = mkdtempSync(join(tmpdir(), "dmi-"));
  for (const [k, v] of Object.entries(dmi)) writeFileSync(join(dir, k), v);
  return execFileSync("sh", [script], { env: { ...process.env, DMI_DIR: dir }, encoding: "utf8" }).trim();
};

test("the install computes the name from the hardware's vendor and model, then NN", async () => {
  expect(await nameOf({ sys_vendor: "Intel(R) Client Systems", product_name: "NUC8i5BEK" })).toBe("intel-r-client-systems-nuc8i5bek-01");
  expect(await nameOf({ sys_vendor: "Micro Computer (HK) Tech Limited", product_name: "Venus Series" })).toBe("micro-computer-hk-tech-venus-series-01");
  expect(await nameOf({ sys_vendor: "MINISFORUM", product_name: "HM80" })).toBe("minisforum-hm80-01");
});

test("a placeholder vendor or model falls back to the board, and then to a plain word, never unassigned", async () => {
  expect(await nameOf({ sys_vendor: "To Be Filled By O.E.M.", product_name: "To Be Filled By O.E.M.", board_vendor: "ASRock", board_name: "4X4 BOX-4800U" })).toBe("asrock-4x4-box-4800u-01");
  expect(await nameOf({})).toBe("device-host-01");
});

test("the name is a valid host name label", async () => {
  const n = await nameOf({ sys_vendor: "A very long vendor name Inc.", product_name: "X".repeat(80) });
  expect(n).toMatch(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/);
  expect(n.length).toBeLessThanOrEqual(63);
});

test("the preseed fixes no host name: the install computes it, and the first-boot mail is carried", () => {
  const preseed = readFileSync(new URL("../lib/deploy/debian-stick/preseed.cfg", import.meta.url), "utf8");
  expect(preseed).not.toMatch(/unassigned/);
  expect(preseed).toContain("sh /device-name.sh");
  expect(preseed).toContain("device-ops-first-boot-mail");
});

test("a machine accepts the fleet key for s-prime from the end of the install, before any bootstrap", () => {
  const preseed = readFileSync(new URL("../lib/deploy/debian-stick/preseed.cfg", import.meta.url), "utf8");
  expect(preseed).toContain("cp /cdrom/device-ops/authorized_keys /target/home/s-prime/.ssh/authorized_keys");
  expect(preseed).toContain("chown -R s-prime:s-prime /home/s-prime/.ssh");
  expect(preseed).toContain("chmod 0700 /home/s-prime/.ssh");
});
