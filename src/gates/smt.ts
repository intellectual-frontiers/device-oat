/** Proves the wipe gate's invariants for EVERY method-chain length with Z3 (WebAssembly), from the same rule table the explorer runs. */
import { init, type Arith, type Bool } from "z3-solver";
import { assertNever } from "../core/result.ts";
import { wipeKinds, wipeRank, wipeRules, type Rank, type WipeKind, type WipeRule } from "./wipe-rules.ts";

export interface Proof { readonly id: string; readonly words: string; readonly rule: string; readonly holds: boolean }

export const prove = async (rules: readonly WipeRule[] = wipeRules, rank: Readonly<Record<WipeKind, Rank>> = wipeRank): Promise<readonly Proof[]> => {
  const { Context } = await init();
  const z = Context("gates");
  const idx = (k: WipeKind) => z.Int.val(wipeKinds.indexOf(k));
  const k = z.Int.const("k"), m = z.Int.const("m"), n = z.Int.const("n");
  const inMethod = (kind: Arith<"gates">): Bool<"gates"> => z.Or(kind.eq(idx("erasing")), kind.eq(idx("verifying")));
  const inv = (kk: Arith<"gates">, mm: Arith<"gates">): Bool<"gates"> => z.And(n.ge(1), z.Implies(inMethod(kk), z.And(mm.ge(0), mm.lt(n))), z.Implies(inMethod(kk).not(), mm.eq(0)));
  const rankOf = (kk: Arith<"gates">, mm: Arith<"gates">): Arith<"gates"> => {
    let e: Arith<"gates"> = z.Int.val(0);
    for (const kind of wipeKinds) {
      const r = rank[kind];
      e = z.If(kk.eq(idx(kind)), z.Int.val(r.constant).add(n.sub(mm).mul(r.perRemaining)).add(n.mul(r.perMethods)), e);
    }
    return e;
  };
  const results: Proof[] = [];
  const unsat = async (assertions: Bool<"gates">[]): Promise<boolean> => {
    const s = new z.Solver();
    for (const a of assertions) s.add(a);
    return (await s.check()) === "unsat";
  };
  const record = (id: string, words: string, rule: string, holds: boolean) => results.push({ id, words, rule, holds });

  record("S1", "the start state satisfies the invariant for every chain length", "start", await unsat([n.ge(1), z.Not(inv(idx("idle"), z.Int.val(0)))]));

  for (const r of rules) {
    const name = `${r.from} + ${r.event}`;
    const pre = z.And(k.eq(idx(r.from)), inv(k, m));
    let k2: Arith<"gates">, m2: Arith<"gates">;
    switch (r.to.kind) {
      case "plain": k2 = idx(r.to.state); m2 = z.Int.val(0); break;
      case "erasing-first-method": k2 = idx("erasing"); m2 = z.Int.val(0); break;
      case "verifying-same-method": k2 = idx("verifying"); m2 = m; break;
      case "erasing-next-method-or-failed": {
        const more = m.add(1).lt(n);
        k2 = z.If(more, idx("erasing"), idx("failed")); m2 = z.If(more, m.add(1), z.Int.val(0)); break;
      }
      default: return assertNever(r.to, "target");
    }
    record("S2", "the invariant (0 <= method < chain length while erasing or verifying) is preserved", name, await unsat([pre, (inv(k2, m2)).not()]));
    record("S3", "failure happens only after the last method of the chain was tried", name, await unsat([pre, k2.eq(idx("failed")), z.Not(m.eq(n.sub(1)))]));
    record("S4", "a non-zero read-back never repeats or revisits an earlier method", name, r.event !== "verified-nonzero" ? true : await unsat([pre, k2.eq(idx("erasing")), m2.le(m)]));
    record("S5", "the ranking function strictly falls, so every run ends for any chain length", name, await unsat([pre, z.Not(rankOf(k, m).gt(rankOf(k2, m2)))]));
  }
  for (const kind of wipeKinds) record("S6", "the ranking function is never negative", kind, await unsat([k.eq(idx(kind)), inv(k, m), rankOf(k, m).lt(0)]));
  return results;
};
