/** `device-oat wipe-disks`: erase every internal disk completely (spec 010). Runs only from the stick in `oat.mode=wipe`, after a typed ERASE. */
import { closeSync, mkdirSync, openSync, readSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { collectDisks } from "../collect/inventory.ts";
import { run } from "../core/exec.ts";
import type { DiskIdentity, DiskKind } from "../domain/types.ts";
import { assertNever } from "../core/result.ts";
import { sayAsk, sayBad, sayOk } from "../ui/screen.ts";
import type { Paths } from "../core/paths.ts";

export type WipeMethod = "nvme-sanitize" | "nvme-format" | "ata-secure-erase" | "blkdiscard-secure" | "blkdiscard" | "overwrite";
export interface Caps { readonly nvmeSanitize: boolean; readonly ataSecureErase: boolean }

/** Which disks a wipe may touch: internal disks only. The stick and removable USB disks are never listed. */
// @satisfies 010-R6
export const wipeTargets = (disks: readonly DiskIdentity[]): readonly DiskIdentity[] => disks.filter((d) => d.role.tag === "test-target");

/** Method order for a disk (spec 010 R3). `overwrite` is always last. */
// @satisfies 010-R3
export const methodChain = (kind: DiskKind, caps: Caps): readonly WipeMethod[] => {
  switch (kind) {
    case "nvme": return [...(caps.nvmeSanitize ? (["nvme-sanitize"] as const) : []), "nvme-format", "blkdiscard-secure", "blkdiscard", "overwrite"];
    case "ssd": return [...(caps.ataSecureErase ? (["ata-secure-erase"] as const) : []), "blkdiscard-secure", "blkdiscard", "overwrite"];
    case "hdd": case "unknown": return [...(caps.ataSecureErase ? (["ata-secure-erase"] as const) : []), "overwrite"];
    case "usb": return ["overwrite"];
    default: return assertNever(kind, "DiskKind");
  }
};

/** 64 sample offsets (1 MiB each) over the disk, always including the first and the last MiB. */
// @satisfies 010-R4
export const sampleOffsets = (sizeBytes: number, n = 64): readonly number[] => {
  const mib = 1024 * 1024; const last = Math.max(0, sizeBytes - mib);
  const out: number[] = [0];
  for (let i = 1; i < n - 1; i++) out.push(Math.min(last, Math.floor((last * i) / (n - 1) / 4096) * 4096));
  out.push(last);
  return [...new Set(out)];
};

export const isAllZero = (b: Uint8Array): boolean => { for (let i = 0; i < b.length; i++) if (b[i] !== 0) return false; return true; };

const verify = (path: string, sizeBytes: number): { readonly ok: boolean; readonly regions: number; readonly badAt: number | null } => {
  const fd = openSync(path, "r"); const buf = Buffer.alloc(1024 * 1024);
  try {
    const offs = sampleOffsets(sizeBytes);
    for (const o of offs) { const n = readSync(fd, buf, 0, buf.length, o); if (!isAllZero(buf.subarray(0, n))) return { ok: false, regions: offs.length, badAt: o }; }
    return { ok: true, regions: offs.length, badAt: null };
  } finally { closeSync(fd); }
};

const detectCaps = async (d: DiskIdentity): Promise<Caps> => {
  const san = d.kind === "nvme" ? await run("nvme", ["id-ctrl", d.path], { timeoutMs: 20_000 }) : null;
  const sanicap = san !== null && san.tag === "ok" ? Number(/^sanicap\s*:\s*(\S+)/m.exec(san.value.stdout)?.[1] ?? "0") : 0;
  const ata = d.kind === "ssd" || d.kind === "hdd" ? await run("hdparm", ["-I", d.path], { timeoutMs: 20_000 }) : null;
  const t = ata !== null && ata.tag === "ok" ? ata.value.stdout : "";
  return { nvmeSanitize: (sanicap & 0b110) !== 0 /* block erase or overwrite supported */, ataSecureErase: /\bnot\s+frozen\b/.test(t) && /supported:\s*enhanced erase|Security:[\s\S]*supported/.test(t) };
};

const attempt = async (m: WipeMethod, d: DiskIdentity): Promise<boolean> => {
  const ok = async (cmd: string, args: readonly string[], ms = 4 * 3600_000): Promise<boolean> => { const r = await run(cmd, args, { timeoutMs: ms }); return r.tag === "ok" && r.value.code === 0; };
  switch (m) {
    case "nvme-sanitize": {
      if (!(await ok("nvme", ["sanitize", d.path, "--sanact=2", "--no-dealloc"]))) return false;
      for (let i = 0; i < 4 * 3600 / 5; i++) {   // poll the sanitize log until the drive says it is done
        const r = await run("nvme", ["sanitize-log", d.path], { timeoutMs: 20_000 });
        const t = r.tag === "ok" ? r.value.stdout : "";
        if (/sstat.*:\s*0x?[0-9a-f]*[1]\b.*completed|Sanitize Operation Completed|\(SSTAT\)\s*:\s*0x101/i.test(t)) return true;
        if (/failed|0x3\b/i.test(t) && !/in progress/i.test(t)) return false;
        await new Promise((res) => setTimeout(res, 5000));
      }
      return false;
    }
    case "nvme-format": return ok("nvme", ["format", d.path, "--ses=1", "--force"]);
    case "ata-secure-erase": return (await ok("hdparm", ["--user-master", "u", "--security-set-pass", "oat", d.path], 60_000)) && (await ok("hdparm", ["--user-master", "u", "--security-erase", "oat", d.path]));
    case "blkdiscard-secure": return ok("blkdiscard", ["--secure", d.path]);
    case "blkdiscard": return ok("blkdiscard", [d.path]);
    case "overwrite": return ok("sh", ["-c", `dd if=/dev/zero of=${d.path} bs=4M oflag=direct conv=fsync status=none; true`]);
  }
};

export interface WipeRecord { readonly disk: string; readonly serial: string; readonly model: string; readonly sizeBytes: number; readonly tried: readonly WipeMethod[]; readonly method: WipeMethod | null; readonly verified: boolean; readonly regions: number; readonly startedAt: string; readonly endedAt: string }

export const wipeOne = async (d: DiskIdentity): Promise<WipeRecord> => {
  const startedAt = new Date().toISOString(); const tried: WipeMethod[] = [];
  const caps = await detectCaps(d); let method: WipeMethod | null = null; let regions = 0; let verified = false;
  for (const m of methodChain(d.kind, caps)) {
    tried.push(m); sayOk(`${d.name}: trying ${m}`);
    if (!(await attempt(m, d))) { sayBad(`${d.name}: ${m} did not work, trying the next`); continue; }
    const v = (() => { try { return verify(d.path, d.sizeBytes); } catch { return { ok: false, regions: 0, badAt: null }; } })();
    regions = v.regions;
    if (v.ok) { method = m; verified = true; break; }
    sayBad(`${d.name}: ${m} finished but old data is still readable${v.badAt === null ? "" : ` (at ${v.badAt})`}, trying the next`);
  }
  return { disk: d.name, serial: d.serial, model: d.model, sizeBytes: d.sizeBytes, tried, method, verified, regions, startedAt, endedAt: new Date().toISOString() };
};

// @satisfies 010-R2
const typedErase = async (seconds: number): Promise<boolean> => {
  process.stdout.write(`\nType ERASE (capital letters) and press Enter within ${seconds}s to wipe ALL of these disks; anything else cancels: `);
  const line = await Promise.race([new Promise<string>((res) => { process.stdin.once("data", (b) => res(String(b).trim())); }), new Promise<string>((res) => setTimeout(() => res(""), seconds * 1000))]);
  return line === "ERASE";
};

// @satisfies 010-R5
export const wipeDisks = async (paths: Paths, notify: (subject: string, body: string) => Promise<void>): Promise<number> => {
  const targets = wipeTargets(await collectDisks());
  if (targets.length === 0) { sayBad("no internal disk found: nothing to wipe"); return 2; }
  if (!process.stdin.isTTY) { sayBad("no console attached: refusing to wipe anything without a person present"); return 2; }
  sayAsk("WIPE: every disk below will be erased COMPLETELY and cannot be recovered:");
  for (const d of targets) console.log(`   ${d.path}  ${d.model}  serial ${d.serial}  ${(d.sizeBytes / 1e9).toFixed(0)} GB`);
  if (!(await typedErase(90))) { sayOk("cancelled: nothing was erased"); return 1; }
  const dir = join(paths.var, "wipes"); mkdirSync(dir, { recursive: true });
  const recs: WipeRecord[] = [];
  for (const d of targets) { const r = await wipeOne(d); recs.push(r); writeFileSync(join(dir, `${r.serial || r.disk}.json`), JSON.stringify(r, null, 2)); }
  try { const stick = "/run/live/medium/device-oat"; writeFileSync(join(stick, "wipe-certificate.json"), JSON.stringify(recs, null, 2)); } catch { /* the stick may be read-only */ }
  const bad = recs.filter((r) => !r.verified);
  const lines = recs.map((r) => `${r.disk} ${r.model} serial ${r.serial}: ${r.verified ? `ERASED with ${r.method}, ${r.regions} sample areas read back as empty` : `NOT VERIFIED (tried ${r.tried.join(", ")})`}`).join("\n");
  if (bad.length === 0) sayOk(`WIPE COMPLETE\n${lines}`); else sayBad(`WIPE FAILED on ${bad.length} disk(s)\n${lines}`);
  await notify(bad.length === 0 ? "WIPE COMPLETE" : "WIPE FAILED", `${bad.length === 0 ? "WHAT HAPPENED: every internal disk was completely erased and checked." : "WHAT HAPPENED: some disks could not be proven empty. Do not hand this machine on."}\nWHAT TO DO: ${bad.length === 0 ? "nothing. The machine has no operating system now and switches itself off." : "try again, or physically destroy the failed disks."}\n\nDETAILS\n${lines}`);
  return bad.length === 0 ? 0 : 1;
};
