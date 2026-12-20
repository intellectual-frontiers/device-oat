/** Branded primitives: a Celsius cannot be passed where Bytes is expected. */
declare const brand: unique symbol;
export type Brand<T, B extends string> = T & { readonly [brand]: B };

export type Celsius = Brand<number, "Celsius">;
export type Bytes = Brand<number, "Bytes">;
export type Percent = Brand<number, "Percent">; // 0..100
export type Seconds = Brand<number, "Seconds">;
export type MachineId = Brand<string, "MachineId">;
export type RunId = Brand<string, "RunId">;

export const celsius = (n: number): Celsius => n as Celsius;
export const bytes = (n: number): Bytes => n as Bytes;
export const seconds = (n: number): Seconds => n as Seconds;
export const percent = (n: number): Percent => Math.min(100, Math.max(0, n)) as Percent;
export const GiB = (n: number): Bytes => bytes(n * 1024 ** 3);
export const toGiB = (b: Bytes): number => b / 1024 ** 3;

/** Machine ids are file-name safe: letters, digits and dashes. */
export const machineId = (raw: string): MachineId =>
  (raw.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "unknown") as MachineId;

export const newRunId = (now: Date = new Date()): RunId =>
  `${now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}-${Math.random().toString(16).slice(2, 6)}` as RunId;
