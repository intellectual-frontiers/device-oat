import { expect, test } from "bun:test";
import { installPlan, uninstallPlan, units, SUDOERS_PATH, TOOL_PACKAGES } from "../src/install/deploy.ts";

// @satisfies 031-FR-002
test("install plan: one account, everything under its home, sudoers pinned, units not root", () => {
  const plan = installPlan("b".repeat(64), "pw");
  expect(plan.filter((s) => s.tag === "account")).toEqual([{ tag: "account", name: "s-device-oat" }]);
  for (const s of plan) if (s.tag === "dir") expect(s.path.startsWith("/home/s-device-oat/")).toBe(true);
  const sudo = plan.find((s) => s.tag === "sudoers");
  expect(sudo?.tag === "sudoers" && sudo.path === SUDOERS_PATH && sudo.text.includes(`sha256:${"b".repeat(64)} `)).toBe(true);
  expect(plan.find((s) => s.tag === "packages")).toEqual({ tag: "packages", names: TOOL_PACKAGES });
  expect(units().map((u) => u.name)).toContain("device-oat-pgdbp.service");
  expect(plan.filter((x) => x.tag === "tool").map((x) => x.tag === "tool" ? x.tool.name : "")).toEqual(["osquery", "otelcol-contrib", "otel-tui"]);
  expect(plan.some((x) => x.tag === "pgdbp")).toBe(true);
  for (const x of plan) if (x.tag === "tool") expect(x.tool.sha256).toMatch(/^[0-9a-f]{64}$/);
  const env = plan.find((x) => x.tag === "file" && x.path.endsWith("pgdbp.env"));
  expect(env?.tag === "file" && env.keep && env.mode === 0o600).toBe(true);
  expect(uninstallPlan()).toContain("/home/s-device-oat");
});
