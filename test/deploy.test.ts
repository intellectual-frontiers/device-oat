import { expect, test } from "bun:test";
import { ensurePlan, installPlan, uninstallPlan, units, SUDOERS_PATH, TOOL_PACKAGES } from "../src/install/deploy.ts";
import { tools } from "../src/install/tools.ts";

// @satisfies 031-FR-002
test("install plan: one account, everything of it under its home, sudoers pinned", () => {
  const plan = installPlan("b".repeat(64));
  expect(plan.filter((s) => s.tag === "account")).toEqual([{ tag: "account", name: "s-device-ops" }]);
  for (const s of plan) if (s.tag === "dir") expect(s.path.startsWith("/home/s-device-ops/")).toBe(true);
  const sudo = plan.find((s) => s.tag === "sudoers");
  expect(sudo?.tag === "sudoers" && sudo.path === SUDOERS_PATH && sudo.text.includes(`sha256:${"b".repeat(64)} `)).toBe(true);
  expect(plan.find((s) => s.tag === "packages")).toEqual({ tag: "packages", names: TOOL_PACKAGES });
  expect(uninstallPlan()).toContain("/home/s-device-ops");
});

// @satisfies 031-FR-010
test("ensure: what is found is used where it is, what is missing is installed device-wide", () => {
  const all = Object.fromEntries(tools().map((t) => [t.name, `/usr/bin/${t.name}`]));
  const none = Object.fromEntries(tools().map((t) => [t.name, null]));
  const present = ensurePlan(all, "0.37.0", "0.37.0", "0.37.0", "pw");
  expect(present.steps.some((s) => s.tag === "tool" || s.tag === "asset")).toBe(false);
  const text = present.steps.filter((s) => s.tag === "unit").map((s) => s.tag === "unit" ? s.text : "").join("\n");
  expect(text).toContain("/usr/bin/otelcol-contrib --config=");
  expect(text).toContain("--osqueryi /usr/bin/osquery ");
  const bare = ensurePlan(none, "0.37.0", null, null, "pw");
  expect(bare.steps.filter((s) => s.tag === "tool").map((s) => s.tag === "tool" ? s.tool.name : "")).toEqual(["osquery", "otelcol-contrib", "otel-tui"]);
  for (const s of bare.steps) if (s.tag === "tool") { expect(s.tool.sha256).toMatch(/^[0-9a-f]{64}$/); expect(s.tool.dir.startsWith("/opt/")).toBe(true); }
  expect(bare.steps.filter((s) => s.tag === "asset").map((s) => s.tag === "asset" ? s.asset : "")).toEqual(["device-pgdbp-0.37.0-linux-x64", "device-oat-0.37.0-linux-x64"]);
  const old = ensurePlan(all, "0.38.0", "0.37.0", "0.38.0", "pw");
  expect(old.steps.filter((s) => s.tag === "asset").map((s) => s.tag === "asset" ? s.to : "")).toEqual(["/opt/device-query/bin/device-pgdbp"]);
});

test("units: the collector, device-query and the login watch stay up; the acceptance checks run by timers", () => {
  const names = units({ osquery: "/o", "otelcol-contrib": "/c" }).map((u) => u.name);
  expect(names).toContain("device-ops-pgdbp.service"); expect(names).toContain("device-ops-weekly.timer");
});
