/** `device-ops oat firmware check|ensure` (spec 011): find firmware that is behind, install it only through safety gates, otherwise explain by email. */
import { defaultPaths } from "../core/paths.ts";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { run } from "../core/exec.ts";
import { collectInventory } from "../collect/inventory.ts";
import { sayAsk, sayBad, sayOk } from "../ui/screen.ts";

export interface FwDevice { readonly name: string; readonly id: string; readonly vendor: string; readonly current: string; readonly newest: string | null; readonly updatable: boolean; readonly needsUser: boolean; readonly summary: string }
export interface BiosFacts { readonly vendor: string; readonly board: string; readonly version: string; readonly date: string }
export type Gate = { readonly tag: "pass" } | { readonly tag: "blocked"; readonly why: string };

const asArr = (u: unknown): readonly Record<string, unknown>[] => (Array.isArray(u) ? u.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null) : []);
const s = (u: unknown): string => (typeof u === "string" ? u : "");

/** Newest release per device from `fwupdmgr get-updates --json`, merged onto `get-devices --json`. Unknown shapes give an empty list, never an exception. */
export const parseFwupd = (devicesJson: string, updatesJson: string): readonly FwDevice[] => {
  const parse = (t: string): Record<string, unknown> => { try { const v: unknown = JSON.parse(t); return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {}; } catch { return {}; } };
  const devs = asArr(parse(devicesJson)["Devices"]); const ups = asArr(parse(updatesJson)["Devices"]);
  const newest = new Map<string, { v: string; summary: string }>();
  for (const u of ups) { const r = asArr(u["Releases"])[0]; if (r !== undefined) newest.set(s(u["DeviceId"]), { v: s(r["Version"]), summary: s(r["Summary"]) }); }
  return devs.filter((d) => s(d["Version"]) !== "").map((d) => {
    const id = s(d["DeviceId"]); const n = newest.get(id); const flags = Array.isArray(d["Flags"]) ? (d["Flags"] as unknown[]).map(String) : [];
    return { name: s(d["Name"]), id, vendor: s(d["Vendor"]), current: s(d["Version"]), newest: n?.v ?? null, updatable: flags.includes("updatable"), needsUser: flags.includes("needs-reboot") ? false : flags.includes("needs-user-action"), summary: n?.summary ?? "" };
  });
};

export const behind = (ds: readonly FwDevice[]): readonly FwDevice[] => ds.filter((d) => d.newest !== null && d.newest !== d.current);

export const biosAgeYears = (date: string, now: Date = new Date()): number | null => {
  const m = /(\d{4})-(\d{2})-(\d{2})|(\d{2})\/(\d{2})\/(\d{4})/.exec(date);
  const t = m === null ? NaN : m[1] !== undefined ? Date.UTC(+m[1], +m[2]! - 1, +m[3]!) : Date.UTC(+m[6]!, +m[4]! - 1, +m[5]!);
  return Number.isNaN(t) ? null : (now.getTime() - t) / (365.25 * 86400_000);
};

const VENDOR_LINKS: readonly (readonly [RegExp, string])[] = [
  [/intel/i, "https://www.intel.com/content/www/us/en/download-center/home.html (search your NUC model; BIOS updates are listed under it)"],
  [/dell/i, "https://www.dell.com/support/home (enter the service tag, then Drivers & Downloads, category BIOS)"],
  [/hp|hewlett/i, "https://support.hp.com/ (enter the serial number, then Software and Drivers, BIOS)"],
  [/lenovo/i, "https://support.lenovo.com/ (enter the serial number, then Drivers & Software, BIOS/UEFI)"],
  [/asus/i, "https://www.asus.com/support/ (search the model, then Driver & Tools, BIOS & FIRMWARE)"],
  [/gigabyte/i, "https://www.gigabyte.com/Support (search the board, then BIOS)"],
  [/micro-star|msi/i, "https://www.msi.com/support (search the board, then BIOS)"],
  [/minisforum/i, "https://www.minisforum.com/support (find the model, then Download, BIOS)"],
  [/beelink/i, "https://www.bee-link.com/ (support, then Downloads for the model)"],
];
export const vendorLink = (vendor: string, board: string): string => VENDOR_LINKS.find(([re]) => re.test(vendor))?.[1] ?? `https://duckduckgo.com/?q=${encodeURIComponent(`${vendor} ${board} BIOS update`)} (search for your exact model; use only the maker's own site)`;

export interface GateInput { readonly mode: "install" | "report"; readonly typedFlash: boolean; readonly acOnline: boolean; readonly batteryPct: number | null; readonly espMounted: boolean; readonly testActive: boolean; readonly device: FwDevice }
/** Every reason NOT to flash, in one pure function. */
export const flashGate = (g: GateInput): Gate => {
  if (g.mode !== "install" && !g.typedFlash) return { tag: "blocked", why: "automatic firmware installs are off (config firmwareAutoUpdate is \"report\") and nobody typed FLASH" };
  if (!g.acOnline) return { tag: "blocked", why: "the machine is not on AC power" };
  if (g.batteryPct !== null && g.batteryPct < 100 && !g.acOnline) return { tag: "blocked", why: "the battery is not full" };
  if (!g.espMounted) return { tag: "blocked", why: "the EFI system partition is not mounted, so a firmware capsule cannot be staged" };
  if (g.testActive) return { tag: "blocked", why: "a test run is active" };
  if (!g.device.updatable) return { tag: "blocked", why: "fwupd does not mark this device as updatable" };
  if (g.device.needsUser) return { tag: "blocked", why: "this update needs a person to take an action first (see the vendor note)" };
  if (g.device.newest === null) return { tag: "blocked", why: "no newer release known" };
  return { tag: "pass" };
};

export const emailBody = (host: string, bios: BiosFacts, devs: readonly FwDevice[], notInstalled: readonly { readonly d: FwDevice; readonly why: string }[], ageNote: string | null): string => [
  `WHAT HAPPENED: the firmware check on ${host} found ${devs.length === 0 ? "no device that fwupd could confirm as behind" : `${devs.length} device(s) whose firmware may be behind`}.${ageNote !== null ? ` ${ageNote}` : ""}`,
  `WHAT TO DO: nothing urgent. Firmware updates fix security and stability bugs, so plan them for a quiet moment. Never switch the machine off during an update, and keep it on mains power.`,
  "",
  "DETAILS",
  `BIOS: ${bios.vendor} ${bios.board}, version ${bios.version}, dated ${bios.date}`,
  ...devs.map((d) => `${d.name} (${d.vendor}): now ${d.current}, newest ${d.newest ?? "unknown"}${notInstalled.find((n) => n.d.id === d.id) !== undefined ? ` - not installed automatically because ${notInstalled.find((n) => n.d.id === d.id)?.why}` : ""}`),
  "",
  "HOW TO UPDATE",
  "1. On the machine (or over SSH as snshah), run:  sudo fwupdmgr refresh && sudo fwupdmgr update",
  "2. Say yes when it asks; the machine restarts by itself and finishes the update while it starts. Do not power it off.",
  `3. The BIOS itself, if fwupd does not list it: get the file from the maker, ${vendorLink(bios.vendor, bios.board)}`,
  "4. After a BIOS update, check the BIOS settings once (boot order, UEFI mode): an update can reset them.",
].join("\n");

const acOnline = (): boolean => { try { const dirs = readdirSync("/sys/class/power_supply"); const mains = dirs.filter((d) => { try { return readFileSync(`/sys/class/power_supply/${d}/type`, "utf8").trim() === "Mains"; } catch { return false; } }); return mains.length === 0 || mains.some((d) => readFileSync(`/sys/class/power_supply/${d}/online`, "utf8").trim() === "1"); } catch { return true; } };

export const firmware = async (sub: "check" | "ensure", cfgMode: "install" | "report", notify: (subject: string, body: string) => Promise<void>, typedFlash = false): Promise<number> => {
  const inv = await collectInventory();
  const bios: BiosFacts = { vendor: inv.board.manufacturer, board: inv.board.product, version: inv.firmware.biosVersion, date: inv.firmware.biosDate };
  sayOk(`BIOS: ${bios.vendor} ${bios.board} ${bios.version} (${bios.date})`);
  if (Bun.which("fwupdmgr") === null) { sayBad("fwupdmgr is not installed: cannot look up firmware updates"); return 1; }
  await run("fwupdmgr", ["refresh", "--force"], { timeoutMs: 120_000 });
  const dj = await run("fwupdmgr", ["get-devices", "--json"], { timeoutMs: 60_000 });
  const uj = await run("fwupdmgr", ["get-updates", "--json"], { timeoutMs: 60_000 });   // exit code 2 means "nothing to update": the JSON is still valid
  const devs = parseFwupd(dj.tag === "ok" ? dj.value.stdout : "", uj.tag === "ok" ? uj.value.stdout : "");
  const old = behind(devs);
  const age = biosAgeYears(bios.date);
  const ageNote = old.length === 0 && age !== null && age > 2 ? `The BIOS is ${age.toFixed(1)} years old and the update catalogue (LVFS) has no entry for this machine, so it cannot be checked automatically. A newer BIOS may exist on the maker's site.` : null;
  for (const d of devs) console.log(`  ${d.newest !== null && d.newest !== d.current ? "BEHIND" : "ok    "} ${d.name.padEnd(36)} ${d.current}${d.newest !== null && d.newest !== d.current ? ` -> ${d.newest}` : ""}`);
  if (old.length === 0 && ageNote === null) { sayOk("all firmware that fwupd knows about is current"); return 0; }
  if (sub === "check") { sayAsk(old.length > 0 ? `${old.length} device(s) are behind` : ageNote ?? ""); return old.length > 0 ? 3 : 0; }
  const notInstalled: { d: FwDevice; why: string }[] = []; let installed = 0;
  const testActive = existsSync(defaultPaths().runs) && (() => { try { return readdirSync(defaultPaths().runs).some((r) => { try { return JSON.parse(readFileSync(`${defaultPaths().runs}/${r}/state.json`, "utf8")).tag === "running"; } catch { return false; } }); } catch { return false; } })();
  for (const d of old) {
    const g = flashGate({ mode: cfgMode, typedFlash, acOnline: acOnline(), batteryPct: null, espMounted: existsSync("/boot/efi/EFI") || existsSync("/boot/efi"), testActive, device: d });
    if (g.tag === "blocked") { notInstalled.push({ d, why: g.why }); continue; }
    sayAsk(`updating ${d.name}: ${d.current} -> ${d.newest}. Do not power the machine off.`);
    const r = await run("fwupdmgr", ["update", d.id, "--no-reboot-check", "-y"], { timeoutMs: 30 * 60_000 });
    if (r.tag === "ok" && r.value.code === 0) installed++; else notInstalled.push({ d, why: "the update command failed or was refused by fwupd" });
  }
  if (installed > 0) sayOk(`${installed} update(s) staged. They finish at the next restart; the machine was NOT restarted by device-ops.`);
  if (notInstalled.length > 0 || ageNote !== null) await notify("FIRMWARE MAY BE BEHIND", emailBody(inv.system.serial === "" ? "this machine" : `this machine (serial ${inv.system.serial})`, bios, old, notInstalled, ageNote));
  return old.length > 0 ? 3 : 0;
};
