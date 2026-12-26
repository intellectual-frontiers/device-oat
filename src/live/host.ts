/** The real device, read-only. DEVICE_OPS_ROOT re-roots file paths (tests and chroots), as everywhere else. */
import { statSync } from "node:fs";
import { join } from "node:path";
import { run } from "../core/exec.ts";
import type { Host } from "./reader.ts";

export const realHost = (root: string): Host => ({
  stat: async (path) => {
    try {
      const s = statSync(join(root, path));
      return { type: s.isDirectory() ? "dir" : s.isFile() ? "file" : "other", mode: s.mode };
    } catch { return null; }
  },
  run: async (cmd, args) => {
    const r = await run(cmd, args, { timeoutMs: 5000 });
    return r.tag === "ok" ? { ok: r.value.code === 0, stdout: r.value.stdout + r.value.stderr } : null;
  },
});
