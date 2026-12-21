/** Suggested host name: the physical hardware plus a two-digit index, e.g. asrock4x4-4800u-01 (spec 013). Pure, so it is unit-tested. */

export interface HardwareNames { readonly vendor: string; readonly product: string; readonly board: string; readonly cpu: string }

const PLACEHOLDER = /^(to be filled|default string|system product|system manufacturer|not specified|not applicable|none|unknown|o\.?e\.?m|type1|123456789|n\/a|base board|board)/i;
const VENDOR_NOISE = /\b(inc|corp|corporation|co|ltd|gmbh|computer|computers|technology|technologies|international|systems?|electronics?|incorporated|company)\b\.?/gi;

const unmark = (s: string): string => s.replace(/\((?:r|tm|c)\)/gi, " ");
const alnum = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const clean = (s: string): string => (PLACEHOLDER.test(s.trim()) ? "" : s.trim());

/** "Ryzen 7 4800U" -> "4800u"; "Core(TM) i7-8559U CPU @ 2.70GHz" -> "8559u"; "" when no model number is recognisable. */
export const cpuToken = (model: string): string => {
  const m = model.match(/\b(?:i[3579]|ryzen\s*[3579]|athlon|celeron|pentium|xeon|n|j)[-\s]*(?:gold\s*|silver\s*)?([a-z]?\d{3,5}[a-z]{0,2}\d?)\b/i) ?? model.match(/\b(\d{4,5}[a-z]{1,2})\b/i);
  return m?.[1] !== undefined ? alnum(m[1]) : "";
};

/** The first value that is a real name, not an empty string or a firmware placeholder. */
export const firstReal = (...values: readonly string[]): string => values.map((v) => v.trim()).find((v) => v !== "" && !PLACEHOLDER.test(v)) ?? "";

const NOISE_WORDS = new Set(["box", "pc", "mini", "desktop", "computer", "series", "system"]);
/** "4X4 BOX-4800U" with cpu "4800u" -> "4x4": generic words and the CPU number are dropped, the name adds the CPU number once. */
const modelCore = (raw: string, cpu: string): string => raw.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t !== "" && !NOISE_WORDS.has(t) && t !== cpu).join("");

export const hostnameBase = (h: HardwareNames): string => {
  const vendorRaw = unmark(clean(h.vendor)).replace(VENDOR_NOISE, " ").trim().split(/\s+/)[0] ?? "";
  const vendor = alnum(vendorRaw);
  const cpu = cpuToken(h.cpu);
  const model = modelCore(clean(h.product) || clean(h.board), cpu);
  const modelPart = model === "" ? "" : model.startsWith(vendor) ? model : `${vendor}${model}`;
  const parts = [modelPart === "" ? vendor : modelPart, cpu !== "" && !modelPart.includes(cpu) ? cpu : ""].filter((p) => p !== "");
  const base = parts.join("-").replace(/^-+|-+$/g, "").slice(0, 55).replace(/-+$/g, "");
  return base === "" ? "device" : base;
};

/** A valid single-label host name (RFC 1123, lower case) or null. */
export const normaliseHostname = (s: string): string | null => {
  const h = s.trim().toLowerCase();
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(h) ? h : null;
};

export const suggestHostname = (h: HardwareNames, index = 1): string => `${hostnameBase(h)}-${String(Math.max(1, Math.min(99, index))).padStart(2, "0")}`;
