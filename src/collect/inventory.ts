/** Read-only hardware inventory: dmidecode, lscpu, sysfs, lsblk. Safe to run on a machine in service. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { bytes, machineId, type MachineId } from "../core/brand.ts";
import { digStr } from "../core/decode.ts";
import { run, readText } from "../core/exec.ts";
import type { DimmInfo, DiskIdentity, DiskRole, Inventory, NicInfo } from "../domain/types.ts";
import { kindOf } from "./smart.ts";

const dmi = async (key: string): Promise<string> => {
  const r = await run("dmidecode", ["-s", key], { timeoutMs: 10_000 });
  return r.tag === "ok" ? (r.value.stdout.split("\n")[0] ?? "").trim() : "";
};

export const parseDimms = (text: string): readonly DimmInfo[] => {
  const out: DimmInfo[] = [];
  for (const block of text.split(/\n(?=Memory Device)/)) {
    if (!block.startsWith("Memory Device")) continue;
    const g = (k: string): string => new RegExp(`^\\s*${k}:\\s*(.*)$`, "m").exec(block)?.[1]?.trim() ?? "";
    out.push({ slot: g("Locator"), size: g("Size"), type: g("Type"), speed: g("Speed"), maker: g("Manufacturer") });
  }
  return out;
};

const ls = (p: string): string[] => { try { return readdirSync(p); } catch { return []; } };
const rd = (p: string): string => { try { return readFileSync(p, "utf8").trim(); } catch { return ""; } };

const nics = (): readonly NicInfo[] =>
  ls("/sys/class/net").filter((n) => !/^(lo|docker|veth|virbr|br-)/.test(n)).map((n) => {
    const speed = Number(rd(`/sys/class/net/${n}/speed`));
    const wifi = existsSync(`/sys/class/net/${n}/wireless`);
    let driver = ""; try { driver = (readFileSync(`/sys/class/net/${n}/device/uevent`, "utf8").match(/^DRIVER=(.*)$/m)?.[1] ?? ""); } catch { /* virtual */ }
    return { name: n, mac: rd(`/sys/class/net/${n}/address`), kind: wifi ? "wifi" : "ethernet", link: rd(`/sys/class/net/${n}/carrier`) === "1", speedMbps: Number.isFinite(speed) && speed > 0 ? speed : null, driver } as NicInfo;
  });

/** Serial if it looks real, else first wired MAC, else DMI uuid prefix. */
/** BIOS placeholders ("To Be Filled By O.E.M.", "Default string"...) are not serial numbers. */
export const isJunkSerial = (serial: string): boolean => { const s = serial.toLowerCase().replace(/[^a-z0-9]/g, ""); return s === "" || /^(none|default|tobefilled|systemserial|notspecified|unknown|0+$|123456789)/.test(s); };
export const pickMachineId = (serial: string, firstMac: string, uuid: string): MachineId => {
  const s = serial.toLowerCase().replace(/[^a-z0-9]/g, "");
  const junk = s === "" || /^(none|default|tobefilled|systemserial|notspecified|unknown|0|123456789)/.test(s);
  const pick = !junk ? serial : firstMac !== "" ? firstMac.replace(/:/g, "") : uuid.slice(0, 8);
  return machineId(pick);
};

export const collectInventory = async (): Promise<Inventory> => {
  const lscpu = await run("lscpu", ["-J"], { timeoutMs: 10_000 });
  const cpu: Record<string, string> = {};
  if (lscpu.tag === "ok") {
    try { for (const e of (JSON.parse(lscpu.value.stdout) as { lscpu: { field: string; data: string }[] }).lscpu) cpu[e.field.replace(/:$/, "")] = e.data; } catch { /* leave empty */ }
  }
  const memInfo = (await readText("/proc/meminfo")) ?? "";
  const kb = Number(/MemTotal:\s+(\d+)/.exec(memInfo)?.[1] ?? 0);
  const dimmText = await run("dmidecode", ["-t", "memory"], { timeoutMs: 10_000 });
  const gpu = await run("lspci", [], { timeoutMs: 10_000 });
  const network = nics();
  const rawSerial = await dmi("system-serial-number");
  const serial = isJunkSerial(rawSerial) ? "" : rawSerial;   // mails then fall back to the MAC-based machine id
  const uuid = await dmi("system-uuid");
  const firstMac = network.find((n) => n.kind === "ethernet")?.mac ?? "";
  return {
    collectedAt: new Date().toISOString(),
    machineId: pickMachineId(serial, firstMac, uuid),
    kernel: rd("/proc/sys/kernel/osrelease"),
    system: { manufacturer: await dmi("system-manufacturer"), product: await dmi("system-product-name"), version: await dmi("system-version"), serial, uuid, chassis: await dmi("chassis-type") },
    board: { manufacturer: await dmi("baseboard-manufacturer"), product: await dmi("baseboard-product-name") },
    firmware: { biosVersion: await dmi("bios-version"), biosDate: await dmi("bios-release-date"), uefi: existsSync("/sys/firmware/efi"), tpm: existsSync("/dev/tpm0") || existsSync("/sys/class/tpm/tpm0") },
    cpu: { model: cpu["Model name"] ?? "", threads: Number(cpu["CPU(s)"] ?? 1) || 1, maxMHz: cpu["CPU max MHz"] ? Number(cpu["CPU max MHz"]) : null, virtualization: /vmx|svm/.test(cpu["Flags"] ?? "") },
    memory: { totalMiB: Math.floor(kb / 1024), dimms: dimmText.tag === "ok" ? parseDimms(dimmText.value.stdout) : [] },
    network,
    graphics: gpu.tag === "ok" ? gpu.value.stdout.split("\n").filter((l) => /vga|3d|display/i.test(l)).map((l) => l.replace(/^\S+\s+/, "")) : [],
    battery: ls("/sys/class/power_supply").some((x) => x.startsWith("BAT")),
  };
};

interface LsblkNode { readonly name?: string; readonly path?: string; readonly type?: string; readonly size?: number | string; readonly model?: string | null; readonly serial?: string | null; readonly tran?: string | null; readonly rota?: boolean | string | number; readonly rm?: boolean | string | number; readonly hotplug?: boolean | string | number; readonly label?: string | null; readonly mountpoints?: readonly (string | null)[]; readonly children?: readonly LsblkNode[] }

const mountsRoot = (n: LsblkNode): boolean => (n.mountpoints ?? []).includes("/") || (n.children ?? []).some(mountsRoot);
const mountsAnything = (n: LsblkNode): boolean => (n.mountpoints ?? []).some((m) => m !== null) || (n.children ?? []).some(mountsAnything);
const truthy = (v: boolean | string | number | undefined): boolean => v === true || v === "1" || v === 1;
const mountsStick = (n: LsblkNode): boolean => (n.mountpoints ?? []).some((m) => m !== null && /^\/(run|lib)\/live\/medium/.test(m)) || (n.children ?? []).some(mountsStick) || n.label === "OAT";   // the installer stick is labelled OAT even when it is not mounted (a stick left in after install)

/** Disks and what each is to this run: the one holding `/` is `system`, the installer stick is `boot-media`, USB is `removable-other`. */
export const collectDisks = async (): Promise<readonly DiskIdentity[]> => {
  const r = await run("lsblk", ["-J", "-b", "-o", "NAME,PATH,TYPE,SIZE,MODEL,SERIAL,TRAN,ROTA,RM,HOTPLUG,LABEL,MOUNTPOINTS"], { timeoutMs: 10_000 });
  if (r.tag === "err") return [];
  let nodes: readonly LsblkNode[] = [];
  try { nodes = (JSON.parse(r.value.stdout) as { blockdevices: LsblkNode[] }).blockdevices; } catch { return []; }
  return nodes.filter((n) => n.type === "disk" && !/^(loop|zram|ram|sr|fd)/.test(n.name ?? "")).map((n) => {
    const name = n.name ?? "?";
    const tran = n.tran ?? "";
    const rota = n.rota === true || n.rota === "1" || n.rota === 1;
    const role: DiskRole = mountsRoot(n) ? { tag: "system" } : mountsStick(n) ? { tag: "boot-media" } : tran === "usb" || truthy(n.rm) || truthy(n.hotplug) ? { tag: "removable-other" } : mountsAnything(n) ? { tag: "system" } : { tag: "test-target" };   // fail closed: removable, hot-plug or anything mounted (also /home, /data, swap) is never a target
    return { name, path: n.path ?? `/dev/${name}`, kind: kindOf(name, tran, rota), sizeBytes: bytes(Number(n.size ?? 0)), model: (n.model ?? "").trim(), serial: (n.serial ?? "").trim(), firmware: "", role };
  });
};

export const dmiString: typeof digStr = digStr;
