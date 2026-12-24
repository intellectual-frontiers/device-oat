/**
 * Evidence osquery cannot give on its own, read by root when the compliance run starts: how the disks are layered (encrypted or not), the effective settings of the SSH daemon, and the facts of the machine that only root may read (serial number, board, BIOS). Each is a list of rows kept like an osquery snapshot.
 *
 * @module
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

export type Row = { readonly [column: string]: string };
type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** Where root leaves the facts only it can read, so that mails sent by the account can name the machine fully. */
export const MACHINE_FACTS_FILE = "/var/lib/device-ops-forensics/machine-facts.json";

/** The disks and what lies on them, one row each, from `lsblk --json`; a disk is encrypted when it is a LUKS volume or a mapped crypt device. A device that holds nothing of the kind is `no`: osquery's own table says nothing for those. */
export const lsblkRows = (json: string): readonly Row[] => {
  let doc: unknown; try { doc = JSON.parse(json); } catch { return []; }
  const rows: Row[] = [];
  const walk = (list: unknown, parent: string): void => {
    if (!Array.isArray(list)) return;
    for (const d of list) {
      if (!isObj(d)) continue;
      const name = text(d["name"]), type = text(d["type"]), fstype = text(d["fstype"]);
      rows.push({ name, type, fstype, size: text(d["size"]), mountpoint: text(d["mountpoint"]), parent, encrypted: fstype === "crypto_LUKS" || type === "crypt" ? "yes" : "no" });
      walk(d["children"], name);
    }
  };
  if (isObj(doc)) walk(doc["blockdevices"], "");
  return rows;
};

const sshdKeys: ReadonlySet<string> = new Set(["permitrootlogin", "passwordauthentication", "pubkeyauthentication", "permitemptypasswords", "x11forwarding", "allowtcpforwarding", "allowagentforwarding", "maxauthtries", "logingracetime", "clientaliveinterval", "clientalivecountmax", "usepam", "kbdinteractiveauthentication", "loglevel", "banner"]);

/** The security settings out of `sshd -T`, one row each. */
export const sshdRows = (out: string): readonly Row[] => out.split("\n").flatMap((l) => { const i = l.indexOf(" "); const key = i < 0 ? l : l.slice(0, i); return sshdKeys.has(key) ? [{ key, value: l.slice(i + 1).trim() }] : []; });

const dmi = (f: string): string => { try { return readFileSync(`/sys/class/dmi/id/${f}`, "utf8").trim(); } catch { return ""; } };
const dmiFields = ["sys_vendor", "product_name", "product_serial", "product_uuid", "board_vendor", "board_name", "board_serial", "bios_vendor", "bios_version", "bios_date"] as const;

/** The machine's identity as root reads it. */
export const machineFacts = (): Row => Object.fromEntries(dmiFields.map((f) => [f, dmi(f)]));

/** Leaves the facts where the account's programs can read them. Silent where the folder cannot be made. */
export const writeMachineFacts = (): void => {
  try { mkdirSync("/var/lib/device-ops-forensics", { recursive: true }); writeFileSync(MACHINE_FACTS_FILE, `${JSON.stringify(machineFacts())}\n`, { mode: 0o644 }); } catch { /* not root, or no state folder */ }
};

/** One field of those facts, empty where the file is missing or lacks it. */
export const factFromFile = (field: string): string => {
  if (!existsSync(MACHINE_FACTS_FILE)) return "";
  try { const j: unknown = JSON.parse(readFileSync(MACHINE_FACTS_FILE, "utf8")); return isObj(j) ? text(j[field]) : ""; } catch { return ""; }
};
