// @satisfies 021-FR-001
/** Firmware facts of this machine (spec 021): BIOS/UEFI, board, microcode, EC and storage firmware, read from sysfs and /proc. Read-only. */
import { existsSync, readFileSync, readdirSync } from "node:fs";

export interface DriveFirmware { readonly device: string; readonly model: string; readonly firmware: string }
export interface FirmwareFacts {
  readonly biosVendor: string;
  readonly biosVersion: string;
  readonly biosDate: string;
  readonly system: string;
  readonly board: string;
  readonly microcode: string;
  readonly ec: string;
  readonly drives: readonly DriveFirmware[];
}

const read = (p: string): string => { try { return existsSync(p) ? readFileSync(p, "utf8").trim() : ""; } catch { return ""; } };
const names = (dir: string, prefix: string): readonly string[] => { try { return readdirSync(dir).filter((n) => n.startsWith(prefix)).sort(); } catch { return []; } };

export const readFirmwareFacts = (): FirmwareFacts => {
  const dmi = (f: string): string => read(`/sys/class/dmi/id/${f}`);
  const microcode = /^microcode\s*:\s*(\S+)/m.exec(read("/proc/cpuinfo"))?.[1] ?? "";
  const nvme = names("/sys/class/nvme", "nvme").map((n): DriveFirmware => ({ device: n, model: read(`/sys/class/nvme/${n}/model`), firmware: read(`/sys/class/nvme/${n}/firmware_rev`) }));
  const sata = names("/sys/block", "sd").map((n): DriveFirmware => ({ device: n, model: read(`/sys/block/${n}/device/model`), firmware: read(`/sys/block/${n}/device/rev`) })).filter((d) => d.model !== "" && !/^(Cruzer|USB|Flash)/i.test(d.model));
  return { biosVendor: dmi("bios_vendor"), biosVersion: dmi("bios_version"), biosDate: dmi("bios_date"), system: `${dmi("sys_vendor")} ${dmi("product_name")}`.trim(), board: `${dmi("board_vendor")} ${dmi("board_name")} ${dmi("board_version")}`.replace(/\s+/g, " ").trim(), microcode, ec: [dmi("ec_firmware_release")].filter((x) => x !== "").join(" "), drives: [...nvme, ...sata] };
};

/** "BECFL357.86A.0089 (06/2021)" or "" when the firmware does not say. */
export const biosLine = (f: FirmwareFacts): string => (f.biosVersion === "" ? "" : `${f.biosVersion}${f.biosDate === "" ? "" : ` (${f.biosDate})`}${f.biosVendor === "" ? "" : `, ${f.biosVendor}`}`);

/** The block shown on screen and in mails. Pure. */
export const renderFacts = (f: FirmwareFacts): string => [
  `BIOS / UEFI:  ${biosLine(f) || "unknown"}`,
  `System:       ${f.system || "unknown"}`,
  `Board:        ${f.board || "unknown"}`,
  `CPU microcode: ${f.microcode || "unknown"}`,
  `Embedded controller: ${f.ec || "not reported"}`,
  ...(f.drives.length === 0 ? ["Drive firmware: not reported"] : f.drives.map((d) => `Drive ${d.device}: ${d.model || "unknown model"}, firmware ${d.firmware || "unknown"}`)),
  "Flashable updates: checked with fwupd/LVFS (`device-ops oat firmware check`); BIOS updates fwupd cannot do must be fetched from the maker's site for the exact model above.",
].join("\n");

/** OpenTelemetry resource attributes. Pure; empty values are left out. */
export const factAttributes = (f: FirmwareFacts): Readonly<Record<string, string>> => {
  const all: Readonly<Record<string, string>> = {
    "device.bios.vendor": f.biosVendor, "device.bios.version": f.biosVersion, "device.bios.date": f.biosDate,
    "device.system": f.system, "device.board": f.board, "device.cpu.microcode": f.microcode, "device.ec.firmware": f.ec,
    ...Object.fromEntries(f.drives.flatMap((d) => [[`device.drive.${d.device}.model`, d.model], [`device.drive.${d.device}.firmware`, d.firmware]])),
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== ""));
};
