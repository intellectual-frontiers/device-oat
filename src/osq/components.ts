/** The machine's parts as a list that can be compared over time: before the burn-in, during, after, and against the accepted list. */
import { osq, type Row } from "./query.ts";
import { collectDisks } from "../collect/inventory.ts";
import type { ComponentRow } from "../ledger/ledger.ts";

export interface Part { readonly kind: string; readonly id: string; readonly detail: string }

/** Only fixed hardware can fail a machine by disappearing. A stick, a keyboard or a USB NIC being pulled is normal operator behaviour. */
export const isFixed = (p: Part): boolean => p.kind === "memory" || p.kind === "pci" || p.kind === "disk" || (p.kind === "nic" && !/^(enx|wl|usb)/.test(p.detail));

const clean = (s: string | undefined): string => (s ?? "").trim();

/** Pure: turn osquery rows into parts. Exported for tests. */
export const partsFromRows = (q: { memory: readonly Row[]; pci: readonly Row[]; usb: readonly Row[]; nics: readonly Row[]; disks: readonly Row[] }): readonly Part[] => [
  ...q.memory.filter((r) => clean(r["size"]) !== "0" && clean(r["size"]) !== "").map((r) => ({ kind: "memory", id: `${clean(r["locator"])}:${clean(r["serial_number"])}`, detail: `${clean(r["size"])} MB ${clean(r["manufacturer"])} ${clean(r["part_number"])}`.trim() })),
  ...q.pci.map((r) => ({ kind: "pci", id: clean(r["pci_slot"]), detail: `${clean(r["vendor"])} ${clean(r["model"])} ${clean(r["pci_class"])}`.trim() })),
  ...q.usb.filter((r) => clean(r["class"]) !== "9").map((r) => ({ kind: "usb", id: `${clean(r["vendor_id"])}:${clean(r["model_id"])}:${clean(r["serial"])}`, detail: `${clean(r["vendor"])} ${clean(r["model"])}`.trim() })),
  ...q.nics.filter((r) => clean(r["mac"]) !== "" && clean(r["mac"]) !== "00:00:00:00:00:00" && !/^(lo|docker|veth|br-|ifb|virbr|tun|tap|wg)/.test(clean(r["interface"]))).map((r) => ({ kind: "nic", id: clean(r["mac"]), detail: clean(r["interface"]) })),
  ...q.disks.map((r) => ({ kind: "disk", id: clean(r["serial"]), detail: `${clean(r["name"])} ${clean(r["model"])} ${clean(r["size"])}` })),
];

/** Pure: parts present in `before` and missing from `after`. A missing part is a failure even if every stress tool passed. */
export const vanished = (before: readonly Part[], after: readonly Part[], onlyFixed = true): readonly Part[] => {
  const now = new Set(after.map((p) => `${p.kind}|${p.id}`));
  return before.filter((p) => (!onlyFixed || isFixed(p)) && !now.has(`${p.kind}|${p.id}`));
};

export const snapshot = async (): Promise<readonly Part[]> => {
  const [memory, pci, usb, nics] = await Promise.all([
    osq("select locator, size, serial_number, manufacturer, part_number from memory_devices"),
    osq("select pci_slot, pci_class, vendor, model from pci_devices"),
    osq("select vendor_id, model_id, serial, vendor, model, class from usb_devices"),
    osq("select d.interface, d.mac from interface_details d"),
  ]);
  const rows = (r: Awaited<typeof memory>): readonly Row[] => (r.tag === "ok" ? r.value : []);
  // disks come from the existing collector (it knows serials); osquery's block_devices has none
  const diskRows = (await collectDisks()).filter((d) => d.kind !== "usb" && d.role.tag !== "boot-media" && d.role.tag !== "removable-other").map((d) => ({ serial: d.serial !== "" ? d.serial : `${d.model}:${d.sizeBytes}`, name: d.name, model: d.model, size: String(d.sizeBytes) }));
  return partsFromRows({ memory: rows(memory), pci: rows(pci), usb: rows(usb), nics: rows(nics), disks: diskRows });
};

export const toRows = (runId: string, phase: ComponentRow["phase"], parts: readonly Part[]): readonly ComponentRow[] => parts.map((p) => ({ runId, phase, kind: p.kind, id: p.id, detail: p.detail }));
