/** Sum types and exhaustiveness helpers. Every fallible function returns a Result; nothing throws across a module boundary. */

export type Result<T, E> =
  | { readonly tag: "ok"; readonly value: T }
  | { readonly tag: "err"; readonly error: E };

export const ok = <T>(value: T): Result<T, never> => ({ tag: "ok", value });
export const err = <E>(error: E): Result<never, E> => ({ tag: "err", error });

export const map = <T, U, E>(r: Result<T, E>, f: (t: T) => U): Result<U, E> =>
  r.tag === "ok" ? ok(f(r.value)) : r;

export const andThen = <T, U, E>(r: Result<T, E>, f: (t: T) => Result<U, E>): Result<U, E> =>
  r.tag === "ok" ? f(r.value) : r;

export const mapErr = <T, E, F>(r: Result<T, E>, f: (e: E) => F): Result<T, F> =>
  r.tag === "err" ? err(f(r.error)) : r;

export const unwrapOr = <T, E>(r: Result<T, E>, fallback: T): T => (r.tag === "ok" ? r.value : fallback);

/** Compile-time proof that a `switch` or `if` chain handled every case. */
export const assertNever = (x: never, what = "value"): never => {
  throw new Error(`unreachable ${what}: ${JSON.stringify(x)}`);
};

/** Run a promise-returning function and capture a thrown error as a typed Err. */
export const attempt = async <T>(f: () => Promise<T>): Promise<Result<T, string>> => {
  try {
    return ok(await f());
  } catch (e: unknown) {
    return err(e instanceof Error ? e.message : String(e));
  }
};
