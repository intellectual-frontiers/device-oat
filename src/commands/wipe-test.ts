/** `device-oat wipe-test <disk> --confirm <serial>`: erase and write-verify a SPARE disk. The only command that writes to a disk. */
import { join } from "node:path";
import { bytes, newRunId } from "../core/brand.ts";
import { type Paths } from "../core/paths.ts";
import { collectDisks } from "../collect/inventory.ts";
import { readSmart } from "../collect/smart.ts";
import { err, ok, assertNever, type Result } from "../core/result.ts";
import { run } from "../core/exec.ts";
import type { DiskIdentity, DiskKind, Outcome, SurfaceResult } from "../domain/types.ts";
import { startJob } from "../run/proc.ts";
import { profileFor, type Depth } from "../run/profile.ts";
import { sayAsk, sayBad, sayOk } from "../ui/screen.ts";

export type Refusal =
  | { readonly tag: "no-such-disk"; readonly asked: string }
  | { readonly tag: "protected-role"; readonly role: string; readonly why: string }
  | { readonly tag: "no-serial"; readonly disk: string }
  | { readonly tag: "serial-not-confirmed"; readonly expected: string };

export const describeRefusal = (r: Refusal): string => {
  switch (r.tag) {
    case "no-such-disk": return `no disk named ${r.asked}; run \`device-oat interrogate\` to list the disks`;
    case "protected-role": return `refusing: ${r.why}`;
    case "no-serial": return `refusing: ${r.disk} reports no serial number to confirm against`;
    case "serial-not-confirmed": return `refusing: type the disk's serial number to confirm (--confirm <serial>; read it from the interrogate output)`;
  }
};

/** Every safety rule in one pure function: only a `test-target` disk, and only with its exact serial typed. */
// @satisfies 001-FR-002
export const planWipe = (disks: readonly DiskIdentity[], asked: string, confirm: string | null): Result<DiskIdentity, Refusal> => {
  const name = asked.replace(/^\/dev\//, "");
  const d = disks.find((x) => x.name === name);
  if (d === undefined) return err({ tag: "no-such-disk", asked });
  switch (d.role.tag) {
    case "system": return err({ tag: "protected-role", role: "system", why: `${d.name} holds the running system` });
    case "boot-media": return err({ tag: "protected-role", role: "boot-media", why: `${d.name} is the installer stick` });
    case "removable-other": return err({ tag: "protected-role", role: "removable-other", why: `${d.name} is a removable USB disk` });
    case "test-target": break;
    default: return assertNever(d.role, "DiskRole");
  }
  if (d.serial === "") return err({ tag: "no-serial", disk: d.name });
  if (disks.filter((x) => x.serial === d.serial).length > 1) return err({ tag: "protected-role", role: "removable-other", why: `serial ${d.serial} is not unique among the disks, so it cannot identify one of them` });
  if (confirm !== d.serial) return err({ tag: "serial-not-confirmed", expected: d.serial });
  return ok(d);
};

export type EraseMethod = "nvme-sanitize" | "blkdiscard-secure" | "blkdiscard" | "overwrite";
/** Preference order: the drive's own sanitize, then secure discard, then plain discard (SSD), then a full overwrite. */
export const eraseCandidates = (kind: DiskKind): readonly EraseMethod[] => {
  switch (kind) {
    case "nvme": return ["blkdiscard-secure", "blkdiscard", "overwrite"];   // nvme sanitize is asynchronous and controller-wide: not used
    case "ssd": return ["blkdiscard-secure", "blkdiscard", "overwrite"];
    case "hdd": case "usb": case "unknown": return ["overwrite"];
    default: return assertNever(kind, "DiskKind");
  }
};

const tryErase = async (m: EraseMethod, d: DiskIdentity, logs: string): Promise<boolean> => {
  switch (m) {
    case "nvme-sanitize": { const r = await run("nvme", ["sanitize", d.path, "--sanact=2", "--force"], { timeoutMs: 3_600_000 }); return r.tag === "ok" && r.value.code === 0; }
    case "blkdiscard-secure": { const r = await run("blkdiscard", ["--secure", d.path], { timeoutMs: 3_600_000 }); return r.tag === "ok" && r.value.code === 0; }
    case "blkdiscard": { const r = await run("blkdiscard", [d.path], { timeoutMs: 3_600_000 }); return r.tag === "ok" && r.value.code === 0; }
    case "overwrite": { const j = startJob("fio", "fio", ["--name=zero", `--filename=${d.path}`, "--rw=write", "--bs=4M", "--direct=1", "--zero_buffers", `--size=${d.sizeBytes}`], join(logs, "zero.log")); return (await j.exited) === 0; }
  }
};

export const wipeTest = async (paths: Paths, asked: string, confirm: string | null, depth: Depth): Promise<number> => {
  const plan = planWipe(await collectDisks(), asked, confirm);
  if (plan.tag === "err") { sayBad(describeRefusal(plan.error)); return 2; }
  const d = plan.value, prof = profileFor(depth);
  const dir = join(paths.runs, `${newRunId()}-wipe-${d.name}`); const logs = join(dir, "logs");
  await Bun.$`mkdir -p ${logs}`.quiet();
  sayAsk(`ERASING ${d.name} (${d.model} ${d.serial}) in 10 seconds. Press Ctrl-C to stop.`);
  for (let i = 10; i > 0; i--) { process.stdout.write(`\r  erasing in ${i} s   `); await new Promise((r) => setTimeout(r, 1000)); }
  console.log("");
  // the disks may have changed during the countdown: same disk, same serial, still an eligible target, or nothing is written
  const again = planWipe(await collectDisks(), asked, confirm);
  if (again.tag === "err" || again.value.serial !== d.serial || again.value.path !== d.path) { sayBad("the disk list changed during the countdown: nothing was erased"); return 2; }
  let method: EraseMethod | null = null;
  for (const m of eraseCandidates(d.kind)) { sayOk(`trying erase method: ${m}`); if (await tryErase(m, d, logs)) { method = m; break; } sayBad(`${m} did not work on this drive, trying the next`); }
  if (method === null) { sayBad("no erase method worked"); return 1; }
  sayOk(`${method === "blkdiscard" ? "trimmed (a plain discard is not a guaranteed erase)" : `erased with ${method}`}. Now writing and verifying a test pattern.`);
  const size = prof.diskSampleGiB === null ? d.sizeBytes : Math.min(d.sizeBytes, prof.diskSampleGiB * 1024 ** 3);
  const out = join(logs, "verify.json");
  const j = startJob("fio", "fio", ["--name=verify", `--filename=${d.path}`, "--rw=write", "--bs=1M", "--direct=1", "--verify=crc32c", "--do_verify=1", `--size=${size}`, `--runtime=${prof.diskMaxSecs}`, "--output-format=json", `--output=${out}`], join(logs, "verify.log"));
  await j.exited;
  const parsed = await Bun.file(out).text().then((t) => JSON.parse(t.slice(t.indexOf("{"))) as { jobs?: { error?: number; write?: { io_bytes?: number } }[] }).catch(() => null);
  const job = parsed?.jobs?.[0];
  const surface: Outcome<SurfaceResult> = job === undefined ? { tag: "not-run", why: "fio produced no result" }
    : { tag: (job.error ?? 0) === 0 ? "passed" : "failed", data: { writtenBytes: bytes(job.write?.io_bytes ?? 0), verifiedBytes: bytes(job.write?.io_bytes ?? 0), errorJobs: job.error ?? 0, sampled: size < d.sizeBytes } } as Outcome<SurfaceResult>;
  const smart = await readSmart(d.path);
  await Bun.write(join(dir, "wipe-test.json"), JSON.stringify({ disk: d, method, surface, smart }, null, 2));
  if (surface.tag === "passed") { sayOk(`DONE. ${d.name}: erased (${method}) and write/verify passed. Saved in ${dir}`); return 0; }
  sayBad(`DONE. ${d.name}: write/verify ${surface.tag}. See ${dir}`); return 1;
};
