/** Load governor: instead of freezing the test when the CPU gets warm, ease the load off in steps (100, 75, 50, 25 percent of the time under load)
 *  and raise it again when the machine cools. Pause and stop remain as last resorts in policy.ts. Pure: readings in, level out. */
export type Level = 25 | 50 | 75 | 100;
export const LEVELS: readonly Level[] = [25, 50, 75, 100];

export interface Gov {
  readonly level: Level; readonly cap: Level; readonly hotSecs: number; readonly coolSecs: number; readonly sinceChange: number;
  readonly prevTemp: number | null; readonly eased: boolean; readonly hist: readonly number[];
}
export const startGov = (cap: Level = 100, start: Level = 25): Gov => ({ level: start <= cap ? start : cap, cap, hotSecs: 0, coolSecs: 0, sinceChange: 0, prevTemp: null, eased: false, hist: [] });

export type GovAction = { readonly tag: "none" } | { readonly tag: "set"; readonly level: Level; readonly why: "ramp-up" | "too-warm" | "rising-fast" };
const down = (l: Level): Level => (l === 100 ? 75 : l === 75 ? 50 : 25);
const up = (l: Level): Level => (l === 25 ? 50 : l === 50 ? 75 : 100);

/** soft = the temperature the governor tries to stay under (about 15 C below the chip's limit). Ticks are dt seconds apart. */
export const stepGov = (g: Gov, tempC: number, soft: number, dt: number): { readonly state: Gov; readonly action: GovAction } => {
  const rate = g.prevTemp === null ? 0 : tempC - g.prevTemp;   // C per tick: noisy (the duty cycle itself makes the temperature wobble by 1-3 C)
  const hist = [...g.hist, tempC].slice(-6);                   // last 10 s: the trend that decides whether the chip is really still heating up
  const avg = (a: readonly number[]): number => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  const trend = hist.length < 6 ? 0 : avg(hist.slice(3)) - avg(hist.slice(0, 3));   // mean of the newest 3 readings minus the mean of the 3 before: duty-cycle wobble averages out
  const hotSecs = tempC >= soft ? g.hotSecs + dt : 0;
  const coolSecs = tempC <= soft - 8 && trend < 3 ? g.coolSecs + dt : 0;   // wobble of a degree or two must not hold the load down for hours
  const sinceChange = g.sinceChange + dt;
  const base = { ...g, hotSecs, coolSecs, sinceChange, prevTemp: tempC, hist };
  const fastRise = rate >= 3 && tempC >= soft - 6;
  const severe = tempC >= soft + 5;   // far over the comfort limit: cut two steps at once instead of one (4X4 BOX overshot 90 C to 102 C with single steps)
  if ((hotSecs >= 6 || fastRise || severe) && g.level > 25 && sinceChange >= (severe ? 4 : 10)) {
    const level = severe ? down(down(g.level)) : down(g.level);
    return { state: { ...base, level, hotSecs: 0, coolSecs: 0, sinceChange: 0, eased: true }, action: { tag: "set", level, why: fastRise ? "rising-fast" : "too-warm" } };
  }
  if (coolSecs >= 20 && g.level < g.cap && sinceChange >= 20) {
    const level = up(g.level) > g.cap ? g.cap : up(g.level);
    return { state: { ...base, level, coolSecs: 0, sinceChange: 0 }, action: { tag: "set", level, why: "ramp-up" } };
  }
  return { state: base, action: { tag: "none" } };
};

/** After a power loss during the burn the next run starts lower: one step under the level that was active. */
export const capAfterCrash = (levelWhenLost: number): Level => { const l = LEVELS.filter((x) => x < levelWhenLost).at(-1); return l ?? 25; };
export const averageLevel = (secs: Readonly<Record<Level, number>>): number => { const t = LEVELS.reduce((a, l) => a + secs[l], 0); return t === 0 ? 100 : Math.round(LEVELS.reduce((a, l) => a + l * secs[l], 0) / t); };
