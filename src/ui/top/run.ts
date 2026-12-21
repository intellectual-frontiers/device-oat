/** `device-oat top`: the live screen. Read-only: it never touches the test, so quitting or a dropped SSH session changes nothing. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { defaultPaths } from "../../core/paths.ts";
import { emptyHistory, gather, gatherOtel, gatherSlow, type Slow } from "./feed.ts";
import { pickGlyphs, renderFrame, type View } from "./render.ts";

export interface TopOptions { readonly once: boolean; readonly kiosk: boolean; readonly ascii: boolean; readonly view: View }

export const runTop = async (o: TopOptions): Promise<number> => {
  const paths = defaultPaths(); const hist = emptyHistory();
  const env = process.env as Readonly<Record<string, string | undefined>>;
  const glyphs = pickGlyphs(env, o.ascii);
  const color = env["NO_COLOR"] === undefined && env["TERM"] !== "dumb" && process.stdout.isTTY === true;
  let slow: Slow = gatherSlow();
  if (!process.stdout.isTTY || o.once) {   // pipe, dumb terminal or --once: one plain frame
    const cols = Number(env["COLUMNS"]) || 80; const rows = Number(env["LINES"]) || 30;
    console.log(renderFrame(gather(paths, slow, hist, await gatherOtel(paths)), { cols, rows, glyphs: glyphs === "full" ? "full" : glyphs, color: false, view: o.view }).join("\n"));
    return 0;
  }
  let view: View = o.view; let prev: string[] = []; let stop = false;
  const out = (s: string): void => { try { process.stdout.write(s); } catch { stop = true; } };
  const restore = (): void => { out("\x1b[?25h\x1b[?1049l\x1b[0m"); try { if (process.stdin.isTTY) process.stdin.setRawMode(false); } catch { /* not a tty */ } };
  const quit = (): void => { stop = true; };
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => { if (!o.kiosk || sig !== "SIGINT") quit(); });
  process.stdout.on("error", quit);
  out("\x1b[?1049h\x1b[?25l\x1b[2J");
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true); process.stdin.resume();
    process.stdin.on("data", (b: Buffer) => { for (const ch of b.toString()) {
      if ((ch === "q" || ch === "\x03") && !o.kiosk) quit();
      else if (ch === "q" && o.kiosk && existsSync(join(paths.var, "acceptance.done"))) { Bun.spawn(["sh", "-c", "systemctl stop device-oat-top.service; systemctl start getty@tty1.service"], { stdout: "ignore", stderr: "ignore" }); }   // a finished machine: q hands the console to a login prompt
      else if (ch === "l") view = "log"; else if (ch === "p") view = "problems"; else if (ch === "d") view = "disks"; else if (ch === "m") view = "main"; else if (ch === "?") view = "help";
      prev = [];
    } });
  }
  process.stdout.on("resize", () => { prev = []; out("\x1b[2J"); });
  let n = 0;
  while (!stop) {
    if (Date.now() - slow.at > 45_000) slow = gatherSlow();
    const cols = process.stdout.columns ?? 80; const rows = process.stdout.rows ?? 25;
    const frame = renderFrame(gather(paths, slow, hist, await gatherOtel(paths)), { cols, rows, glyphs, color, view });
    let buf = "";
    frame.forEach((l, i) => { if (prev[i] !== l) buf += `\x1b[${i + 1};1H${l}`; });   // only changed lines: cheap on slow links
    if (buf !== "") out(buf);
    prev = frame; n++;
    await Bun.sleep(1000);
  }
  restore();
  return 0;
};
