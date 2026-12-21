import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const script = readFileSync("image/live/includes.chroot/usr/local/sbin/device-oat-installer", "utf8").split("\n");
const LONG = /(^|[\s;(&|])(unsquashfs|mkfs\.ext4|grub-install|update-grub|apt-get|dd)\s/;

test("long-running installer commands run through the `long` helper (017-FR-003)", () => {
  const offenders = script
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => !line.trimStart().startsWith("#") && LONG.test(line) && !/\blong\b/.test(line) && !/apt-get -s |unsquashfs -s |UPD=/.test(line))
    .map(({ n, line }) => `${n}: ${line.slice(0, 100)}`);
  expect(offenders).toEqual([]);
});

test("the helper refreshes at most every 3 s and states what is normal", () => {
  const body = script.join("\n");
  expect(body).toContain("LONG_STEP_SECONDS=15");
  expect(body).toContain("e%3");
  expect(body).toContain("normal:");
});
