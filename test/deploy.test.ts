import { expect, test } from "bun:test";
import { installPlan, uninstallPlan, units, SUDOERS_PATH, TOOL_PACKAGES } from "../src/install/deploy.ts";

// @satisfies 031-FR-002
test("install plan: one account, everything under its home, sudoers pinned, units not root", () => {
  const plan = installPlan("b".repeat(64));
  expect(plan.filter((s) => s.tag === "account")).toEqual([{ tag: "account", name: "s-device-oat" }]);
  for (const s of plan) if (s.tag === "dir") expect(s.path.startsWith("/home/s-device-oat/")).toBe(true);
  const sudo = plan.find((s) => s.tag === "sudoers");
  expect(sudo?.tag === "sudoers" && sudo.path === SUDOERS_PATH && sudo.text.includes(`sha256:${"b".repeat(64)} `)).toBe(true);
  expect(plan.find((s) => s.tag === "packages")).toEqual({ tag: "packages", names: TOOL_PACKAGES });
  expect(units().map((u) => u.name).sort()).toEqual(["device-oat-login-watch.service", "device-oat-supervisor.service"]);
  expect(uninstallPlan()).toContain("/home/s-device-oat");
});
