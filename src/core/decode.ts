/** Tiny decoder combinators: external JSON (smartctl, lsblk, config) becomes typed data or a precise error. No `any`. */
import { err, ok, type Result } from "./result.ts";

export interface DecodeError { readonly path: string; readonly expected: string; readonly got: string }
export type Decoder<T> = (u: unknown, path?: string) => Result<T, DecodeError>;

const kind = (u: unknown): string => (u === null ? "null" : Array.isArray(u) ? "array" : typeof u);
const bad = (path: string, expected: string, u: unknown) => err({ path, expected, got: kind(u) });

export const str: Decoder<string> = (u, p = "$") => (typeof u === "string" ? ok(u) : bad(p, "string", u));
export const num: Decoder<number> = (u, p = "$") => (typeof u === "number" && Number.isFinite(u) ? ok(u) : bad(p, "number", u));
export const bool: Decoder<boolean> = (u, p = "$") => (typeof u === "boolean" ? ok(u) : bad(p, "boolean", u));
export const anyRecord: Decoder<Readonly<Record<string, unknown>>> = (u, p = "$") =>
  typeof u === "object" && u !== null && !Array.isArray(u) ? ok(u as Record<string, unknown>) : bad(p, "object", u);

export const nullable = <T>(d: Decoder<T>): Decoder<T | null> => (u, p = "$") => (u === null ? ok(null) : d(u, p));
export const orElse = <T>(d: Decoder<T>, fallback: T): Decoder<T> => (u, p = "$") => {
  const r = d(u, p);
  return r.tag === "ok" ? r : ok(fallback);
};

export const array = <T>(d: Decoder<T>): Decoder<readonly T[]> => (u, p = "$") => {
  if (!Array.isArray(u)) return bad(p, "array", u);
  const out: T[] = [];
  for (let i = 0; i < u.length; i++) {
    const r = d(u[i], `${p}[${i}]`);
    if (r.tag === "err") return r;
    out.push(r.value);
  }
  return ok(out);
};

type Shape = Readonly<Record<string, Decoder<unknown>>>;
type Decoded<S extends Shape> = { readonly [K in keyof S]: S[K] extends Decoder<infer T> ? T : never };

/** Decode an object; every listed field is decoded (use orElse/nullable for optional fields). */
export const object = <S extends Shape>(shape: S): Decoder<Decoded<S>> => (u, p = "$") => {
  const rec = anyRecord(u, p);
  if (rec.tag === "err") return rec;
  const out: Record<string, unknown> = {};
  for (const [k, d] of Object.entries(shape)) {
    const r = d(rec.value[k], `${p}.${k}`);
    if (r.tag === "err") return r;
    out[k] = r.value;
  }
  return ok(out as Decoded<S>);
};

/** Walk a path of keys into unknown data without throwing; missing => undefined. */
export const dig = (u: unknown, ...keys: readonly (string | number)[]): unknown => {
  let cur: unknown = u;
  for (const k of keys) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string | number, unknown>)[k];
  }
  return cur;
};

export const digNum = (u: unknown, ...keys: readonly (string | number)[]): number | null => {
  const v = dig(u, ...keys);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
export const digStr = (u: unknown, ...keys: readonly (string | number)[]): string | null => {
  const v = dig(u, ...keys);
  return typeof v === "string" ? v : null;
};
export const digBool = (u: unknown, ...keys: readonly (string | number)[]): boolean | null => {
  const v = dig(u, ...keys);
  return typeof v === "boolean" ? v : null;
};
