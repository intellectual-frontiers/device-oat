/** Plain-spoken, colour-coded console output: green = fine, magenta = needs you, red = problem. */
const C = { ok: "\x1b[1;97;42m", ask: "\x1b[1;97;45m", bad: "\x1b[1;97;41m", off: "\x1b[0m" } as const;
const pad = (s: string): string => ` ${s.padEnd(76)} `;
export const sayOk = (s: string): void => console.log(`${C.ok}${pad(` OK     ${s}`)}${C.off}`);
export const sayAsk = (s: string): void => console.log(`${C.ask}${pad(` ACTION NEEDED   ${s}`)}${C.off}`);
export const sayBad = (s: string): void => console.log(`${C.bad}${pad(` PROBLEM   ${s}`)}${C.off}`);
export const step = (n: number, total: number, title: string, hint = ""): void => { console.log(""); sayOk(`STEP ${n} of ${total}: ${title}`); if (hint !== "") console.log(`         ${hint}`); };
/** One updating line, redrawn every second so the screen never looks frozen. */
export const tick = (text: string): void => { const w = Math.max(40, (process.stdout.columns ?? 80) - 4); const t = text.length > w ? `${text.slice(0, w - 1)}…` : text; process.stdout.write(`\r\x1b[K${C.ok} ${t} ${C.off}`); };   // never wider than the screen, or \r only rewrites the last wrapped row
export const endTick = (): void => { process.stdout.write("\n"); };
export const mmss = (secs: number): string => `${Math.floor(secs / 60)} min ${String(Math.floor(secs % 60)).padStart(2, "0")} s`;
