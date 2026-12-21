/** Gates whose states carry no data: a transition table over literal kinds. */
import { err, ok, type Result } from "../core/result.ts";
import type { Machine, StateInvariant, TransitionInvariant, Unreachable } from "./machine.ts";

export interface Row<S extends string, E extends string> { readonly from: S; readonly event: E; readonly to: S }
export interface PlainSpec<S extends string, E extends string> {
  readonly name: string;
  readonly initial: S;
  readonly states: readonly S[];
  readonly events: readonly E[];
  readonly terminal: readonly S[];
  readonly rows: readonly Row<S, E>[];
  readonly transitionInvariants: readonly TransitionInvariant<{ readonly kind: S }, { readonly kind: E }>[];
  readonly unreachable: readonly Unreachable[];
}

export const plainMachine = <S extends string, E extends string>(spec: PlainSpec<S, E>): Machine<{ readonly kind: S }, { readonly kind: E }> => {
  const stateInvariants: readonly StateInvariant<{ readonly kind: S }>[] = [];
  const step = (s: { readonly kind: S }, e: { readonly kind: E }): Result<{ readonly kind: S }, string> => {
    const row = spec.rows.find((r) => r.from === s.kind && r.event === e.kind);
    return row === undefined ? err(`${e.kind} is not allowed in ${s.kind}`) : ok({ kind: row.to });
  };
  return {
    name: spec.name,
    initial: { kind: spec.initial },
    events: spec.events.map((kind) => ({ kind })),
    stateKinds: spec.states,
    step,
    isTerminal: (s) => spec.terminal.includes(s.kind),
    stateInvariants,
    transitionInvariants: spec.transitionInvariants,
    unreachable: spec.unreachable,
  };
};
