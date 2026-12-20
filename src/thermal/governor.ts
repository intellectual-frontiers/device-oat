/** Load governor: instead of freezing the test when the CPU gets warm, ease the load off in steps (100, 75, 50, 25 percent of the time under load)
 *  and raise it again when the machine cools. Pause and stop remain as last resorts in policy.ts. Pure: readings in, level out. */
export type Level = 25 | 50 | 75 | 100;
export const LEVELS: readonly Level[] = [25, 50, 75, 100];

export interface Gov {
  readonly level: Level; readonly cap: Level; readonly hotSecs: number; readonly coolSecs: number; readonly sinceChange: number;
  readonly prevTemp: number | null; readonly eased: boolean;
}
export const startGov = (cap: Level = 100, start: Level = 25): Gov => ({ level: start <= cap ? start : cap, cap, hotSecs: 0, coolSecs: 0, sinceChange: 0, prevTemp: null, eased: false });

export type GovAction = { readonly tag: "none" } | { readonly tag: "set"; readonly level: Level; readonly why: "ramp-up" | "too-warm" | "rising-fast" };
const down = (l: Level): Level => (l === 100 ? 75 : l === 75 ? 50 : 25);
const up = (l: Level): Level => (l === 25 ? 50 : l === 50 ? 75 : 100);

/** soft = the temperature the governor tries to stay under (about 15 C below the chip's limit). Ticks are dt seconds apart. */
export const stepGov = (g: Gov, tempC: number, soft: number, dt: number): { readonly state: Gov; readonly action: GovAction } => {
  const rate = g.prevTemp === null ? 0 : tempC - g.prevTemp;   // C per tick
  const hotSecs = tempC >= soft ? g.hotSecs + dt : 0;
  const coolSecs = tempC <= soft - 8 && rate < 1 ? g.coolSecs + dt : 0;
  const sinceChange = g.sinceChange + dt;
  const base = { ...g, hotSecs, coolSecs, sinceChange, prevTemp: tempC };
  const fastRise = rate >= 3 && tempC >= soft - 6;
  if ((hotSecs >= 6 || fastRise) && g.level > 25 && sinceChange >= 10) {
    const level = down(g.level);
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
