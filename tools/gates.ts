/** Explores every gate state machine exhaustively and fails on any violation. */
import { run, type Report } from "../src/gates/machine.ts";
import { wipeMachine } from "../src/gates/wipe.ts";

/** Chains in spec 010 R3 have 1 to 5 methods; 1 to 6 are explored. */
export const reports = (): readonly Report[] => [1, 2, 3, 4, 5, 6].map((n) => run(wipeMachine(n)));

if (import.meta.main) {
  const rs = reports();
  for (const r of rs) for (const v of r.violations) console.error(`gates: ${v}`);
  for (const r of rs) console.log(`gates: ${r.name}: ${r.states} states, ${r.pairs} pairs (${r.legal} legal, ${r.illegal} illegal explored)`);
  process.exit(rs.every((r) => r.violations.length === 0) ? 0 : 1);
}
