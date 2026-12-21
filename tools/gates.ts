/** Explores every gate state machine exhaustively and proves the wipe gate's invariants for every chain length with Z3; fails on any violation. */
import { mergeMachine } from "../src/gates/merge.ts";
import { run, type Report } from "../src/gates/machine.ts";
import { releaseMachine } from "../src/gates/release.ts";
import { prove, type Proof } from "../src/gates/smt.ts";
import { wipeMachine } from "../src/gates/wipe.ts";

/** Chains in spec 010 R3 have 1 to 5 methods; 1 to 6 are explored. */
export const reports = (): readonly Report[] => [...[1, 2, 3, 4, 5, 6].map((n) => run(wipeMachine(n))), run(releaseMachine()), run(mergeMachine())];

export const failedProofs = (ps: readonly Proof[]): readonly Proof[] => ps.filter((p) => !p.holds);

if (import.meta.main) {
  const rs = reports();
  for (const r of rs) for (const v of r.violations) console.error(`gates: ${v}`);
  for (const r of rs) console.log(`gates: ${r.name}: ${r.states} states, ${r.pairs} pairs (${r.legal} legal, ${r.illegal} illegal explored)`);
  const ps = await prove();
  for (const p of failedProofs(ps)) console.error(`gates: SMT ${p.id} fails at ${p.rule}: ${p.words}`);
  console.log(`gates: Z3 proved ${ps.filter((p) => p.holds).length} of ${ps.length} obligations for every chain length`);
  process.exit(rs.every((r) => r.violations.length === 0) && failedProofs(ps).length === 0 ? 0 : 1);
}
