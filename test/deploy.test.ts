import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import { COLLECTOR_CONFIG, COLLECTOR_SERVICE, osqueryFragment, ensureConfigSteps, ensureInstallSteps, installPlan, uninstallPlan, units, SUDOERS_PATH, TOOL_PACKAGES } from "../src/install/deploy.ts";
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
test("ensure: what is found is used where it is, what is missing is installed, as the distribution does it", () => {
  const all = Object.fromEntries(tools().map((t) => [t.name, `/usr/bin/${t.name}`]));
  const none = Object.fromEntries(tools().map((t) => [t.name, null]));
  expect(ensureInstallSteps(all, "0.37.0", "0.37.0")).toEqual([]);
  const text = ensureConfigSteps({ osquery: "/usr/bin/osqueryd", "otelcol-contrib": "/usr/bin/otelcol-contrib" }, "pw", "system").filter((s) => s.tag === "unit").map((s) => s.tag === "unit" ? s.text : "").join("\n");
  expect(text).not.toContain("otelcol-contrib --config=");   // the package's own service runs it
  expect(text).toContain("--osqueryi /usr/bin/osqueryd ");
  const bare = ensureInstallSteps(none, "0.37.0", null);
  expect(bare.filter((s) => s.tag === "tool").map((s) => s.tag === "tool" ? s.tool.name : "")).toEqual(["osquery", "otelcol-contrib", "otel-tui"]);
  expect(tools().every((t) => t.repo.includes("/") && t.tar.test(t.name === "osquery" ? "osquery-5.20.0_1.linux_x86_64.tar.gz" : t.name === "otel-tui" ? "otel-tui_Linux_x86_64.tar.gz" : `${t.name}_0.131.0_linux_amd64.tar.gz`))).toBe(true);
  const osq = tools()[0]; expect(osq?.deb !== null && osq?.rpm !== null && osq?.dir === "/opt/osquery").toBe(true);   // osquery's own package puts it in /opt/osquery; the others go to /usr
  expect(tools().filter((t) => t.name !== "osquery").every((t) => t.dir === "/usr/local/bin")).toBe(true);
  expect(bare.filter((s) => s.tag === "asset").map((s) => s.tag === "asset" ? s.asset : "")).toEqual(["device-pgdbp-0.37.0-linux-x64"]);
  const old = ensureInstallSteps(all, "0.38.0", "0.37.0");
  expect(old.filter((s) => s.tag === "asset").map((s) => s.tag === "asset" ? s.to : "")).toEqual(["/opt/device-query/bin/device-pgdbp"]);
});

test("units: the collector, device-query and the login watch stay up; the acceptance checks run by timers", () => {
  const names = units({ osquery: "/o", "otelcol-contrib": "/c" }, "user").map((u) => u.name);
  expect(names).toContain("device-ops-pgdbp.service"); expect(names).toContain("device-ops-weekly.timer");
});

import { countPending, detectManager, managers } from "../src/install/pkgmgr.ts";
test("package managers: the same sentence on any distribution", () => {
  const apt = managers[0], dnf = managers[1], zyp = managers[2], pac = managers[3];
  if (apt === undefined || dnf === undefined || zyp === undefined || pac === undefined) throw new Error("managers");
  expect(countPending(apt, "Inst libc6 [1] (2 x)\nInst bash [1] (2 y)\nConf libc6\n")).toBe(2);
  expect(countPending(dnf, "\nkernel.x86_64   6.1.2-1.fc40   updates\nbash.x86_64   5.2-3.fc40   updates\n")).toBe(2);
  expect(countPending(zyp, "S | Repository | Name | Current | Available\nv | repo-oss | bash | 5.1 | 5.2 | x86_64\n")).toBe(1);
  expect(countPending(pac, "bash 5.2-1 -> 5.2-2\nlinux 6.1-1 -> 6.1-2\n")).toBe(2);
  expect(detectManager((p) => p === "dnf")?.name).toBe("dnf");
  expect(detectManager(() => false)).toBeNull();
});

test("a collector that came as a package keeps its own service and config path; one we unpacked is ours", () => {
  const used = { osquery: "/opt/osquery/bin/osqueryd", "otelcol-contrib": "/usr/bin/otelcol-contrib" };
  const sys = ensureConfigSteps(used, "pw", "system");
  expect(sys.some((s) => s.tag === "file" && s.path === COLLECTOR_CONFIG)).toBe(true);
  expect(sys.some((s) => s.tag === "service" && s.unit === COLLECTOR_SERVICE)).toBe(true);
  expect(sys.some((s) => s.tag === "unit" && s.path.endsWith("device-ops-otelcol.service"))).toBe(false);
  const own = ensureConfigSteps({ ...used, "otelcol-contrib": "/usr/local/bin/otelcol-contrib" }, "pw", "user");
  expect(own.some((s) => s.tag === "unit" && s.path.endsWith("device-ops-otelcol.service"))).toBe(true);
  expect(own.some((s) => s.tag === "service")).toBe(false);
  expect(osqueryFragment("/x/ledger.db")).toContain('"path": "/x/ledger.db"');
});

import { mkdtempSync as mkd, writeFileSync as wf } from "node:fs";
import { tmpdir as td } from "node:os";
import { join as jn } from "node:path";
import { DEFAULT_ACCOUNT, accountText, checkAccount, accountFromFile } from "../src/core/account.ts";
test("the account is the default, or the one the install recorded, and only plain names are accepted", () => {
  const dir = mkd(jn(td(), "dops-acct-")); const file = jn(dir, "account");
  expect(accountFromFile(file)).toEqual(DEFAULT_ACCOUNT);                                                   // no file: the default
  wf(file, accountText({ name: "ops2", group: "staff", home: "/srv/ops2" }));
  expect(accountFromFile(file)).toEqual({ name: "ops2", group: "staff", home: "/srv/ops2" });
  wf(file, "name=ops3\n"); expect(accountFromFile(file)).toEqual({ name: "ops3", group: "ops3", home: "/home/ops3" });   // group and home follow the name
  wf(file, "name=a b\n"); expect(accountFromFile(file)).toEqual(DEFAULT_ACCOUNT);                           // an unusable file is not trusted
  expect(checkAccount({ name: "ok_1", group: "g", home: "/home/ok_1" }).tag).toBe("ok");
  for (const bad of [{ name: "Root!", group: "g", home: "/h" }, { name: "a", group: "g;x", home: "/h" }, { name: "a", group: "g", home: "relative" }, { name: "a", group: "g", home: "/h/../etc" }, { name: "a", group: "g", home: "/" }]) expect(checkAccount(bad).tag).toBe("err");
  const text = ensureConfigSteps({ osquery: "/usr/bin/osqueryd", "otelcol-contrib": "/usr/bin/otelcol-contrib" }, "pw", "system", "pw2").filter((s) => s.tag === "file" && s.path.endsWith("pgdbp.env")).map((s) => (s.tag === "file" ? s.text : "")).join("");
  expect(text).toContain("DEVICE_PGDBP_ELEVATED_PASSWORD=pw2");
});

test("osquery fragment: the packs, decorators and an opt-in events fragment are valid configuration", async () => {
  const { osqueryFragment, eventsFragment } = await import("../src/install/deploy.ts");
  const f = JSON.parse(osqueryFragment("/x/ledger.db"));
  expect(Object.keys(f.packs)).toEqual(["device-ops-compliance", "device-ops-packages-deb", "device-ops-packages-rpm", "device-ops-packages-pacman", "device-ops-changes", "device-ops-soc2"]);
  expect(f.decorators.load[0]).toContain("system_info");
  expect(f.auto_table_construction.device_runs.path).toBe("/x/ledger.db");
  const e = JSON.parse(eventsFragment());
  expect(e.options.disable_events).toBe(false);
  expect(Object.keys(e.file_paths)).toContain("identity");
  const deb = JSON.parse(readFileSync(new URL("../src/install/compliance-pack-deb.json", import.meta.url).pathname, "utf8"));
  expect(deb.discovery[0]).toContain("deb_packages");
});

test("osquery results: the changes pack is differential, pacman has its own discovery, and device-query is given the results log", async () => {
  const { osqueryFragment, units, OSQUERY_RESULTS_LOG } = await import("../src/install/deploy.ts");
  const f = JSON.parse(osqueryFragment("/x/ledger.db"));
  expect(Object.keys(f.packs)).toContain("device-ops-changes");
  expect(Object.keys(f.packs)).toContain("device-ops-packages-pacman");
  const changes = JSON.parse(readFileSync(new URL("../src/install/changes-pack.json", import.meta.url).pathname, "utf8"));
  expect(Object.values<{ snapshot: boolean }>(changes.queries).map((q) => q.snapshot)).toEqual([false, false, false, false, false]);
  expect(Object.keys(changes.queries)).toEqual(["accounts_changed", "ssh_keys_changed", "listening_ports_changed", "kernel_modules_changed", "sudoers_changed"]);
  const pacman = JSON.parse(readFileSync(new URL("../src/install/compliance-pack-pacman.json", import.meta.url).pathname, "utf8"));
  expect(pacman.discovery[0]).toContain("pacman_packages");
  const pg = units({ osquery: "/o", "otelcol-contrib": "/c" }, "user").find((u) => u.name === "device-ops-pgdbp.service");
  expect(pg?.text).toContain(`--results-log ${OSQUERY_RESULTS_LOG}`);
});
