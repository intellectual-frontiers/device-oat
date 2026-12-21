/** A gate as a typed state machine whose every (state, event) pair is explored, illegal pairs included. */
import type { Result } from "../core/result.ts";

export interface Tagged { readonly kind: string }

export interface StateInvariant<S> { readonly id: string; readonly words: string; readonly holds: (s: S) => boolean }
export interface TransitionInvariant<S, E> { readonly id: string; readonly words: string; readonly holds: (from: S, e: E, to: S) => boolean }
/** With every event of the listed kinds removed from the alphabet, none of the listed state kinds can be reached. */
export interface Unreachable { readonly id: string; readonly words: string; readonly without: readonly string[]; readonly unreachable: readonly string[] }

export interface Machine<S extends Tagged, E extends Tagged> {
  readonly name: string;
  readonly initial: S;
  readonly events: readonly E[];
  readonly stateKinds: readonly S["kind"][];
  readonly step: (s: S, e: E) => Result<S, string>;
  readonly isTerminal: (s: S) => boolean;
  readonly stateInvariants: readonly StateInvariant<S>[];
  readonly transitionInvariants: readonly TransitionInvariant<S, E>[];
  readonly unreachable: readonly Unreachable[];
}

export interface Report {
  readonly name: string;
  readonly states: number;
  readonly pairs: number;
  readonly legal: number;
  readonly illegal: number;
  readonly violations: readonly string[];
}

interface Graph<S> { readonly states: ReadonlyMap<string, S>; readonly edges: ReadonlyMap<string, readonly string[]> }

const key = (s: Tagged): string => JSON.stringify(s);

const explore = <S extends Tagged, E extends Tagged>(m: Machine<S, E>, without: readonly string[], violations: string[], count: boolean): { graph: Graph<S>; legal: number; illegal: number; pairs: number } => {
  const events = m.events.filter((e) => !without.includes(e.kind));
  const states = new Map<string, S>([[key(m.initial), m.initial]]);
  const edges = new Map<string, string[]>();
  const queue: S[] = [m.initial];
  let legal = 0, illegal = 0, pairs = 0;
  for (let s = queue.shift(); s !== undefined; s = queue.shift()) {
    const from = key(s);
    const out: string[] = [];
    edges.set(from, out);
    for (const e of events) {
      pairs++;
      let r: Result<S, string>;
      try { r = m.step(s, e); } catch (x: unknown) { if (count) violations.push(`${m.name}: step threw on ${from} + ${e.kind}: ${x instanceof Error ? x.message : String(x)}`); continue; }
      if (r.tag === "err") {
        illegal++;
        continue;
      }
      legal++;
      if (count) {
        if (m.isTerminal(s)) violations.push(`${m.name}: terminal state ${from} accepts ${e.kind}`);
        for (const ti of m.transitionInvariants) if (!ti.holds(s, e, r.value)) violations.push(`${m.name}: ${ti.id} broken by ${from} + ${e.kind} -> ${key(r.value)}`);
      }
      const to = key(r.value);
      out.push(to);
      if (!states.has(to)) { states.set(to, r.value); queue.push(r.value); }
    }
  }
  return { graph: { states, edges }, legal, illegal, pairs };
};

export const run = <S extends Tagged, E extends Tagged>(m: Machine<S, E>): Report => {
  const violations: string[] = [];
  const { graph, legal, illegal, pairs } = explore(m, [], violations, true);
  for (const [k, s] of graph.states) for (const si of m.stateInvariants) if (!si.holds(s)) violations.push(`${m.name}: ${si.id} broken in ${k}`);
  const reached = new Set([...graph.states.values()].map((s) => s.kind));
  for (const kind of m.stateKinds) if (!reached.has(kind)) violations.push(`${m.name}: state kind ${kind} is never reached`);
  // every reachable state can still reach a terminal state
  const canFinish = new Set<string>([...graph.states].filter(([, s]) => m.isTerminal(s)).map(([k]) => k));
  for (let grew = true; grew;) {
    grew = false;
    for (const [k, outs] of graph.edges) if (!canFinish.has(k) && outs.some((o) => canFinish.has(o))) { canFinish.add(k); grew = true; }
  }
  for (const k of graph.states.keys()) if (!canFinish.has(k)) violations.push(`${m.name}: ${k} cannot reach a terminal state`);
  for (const u of m.unreachable) {
    const g = explore(m, u.without, violations, false).graph;
    for (const s of g.states.values()) if (u.unreachable.includes(s.kind)) violations.push(`${m.name}: ${u.id} broken: ${s.kind} reachable without ${u.without.join(", ")}`);
  }
  return { name: m.name, states: graph.states.size, pairs, legal, illegal, violations };
};

