/**
 * The state machine with hysteresis (spec 033 FR-004). Pure: it holds no clock and no file.
 * A worse observation must be seen twice running (the milder is taken), `failed` at once; an improvement must be seen six times running (the worst of them is taken); `unknown` changes nothing.
 *
 * @module
 */
import { type Seen, type State, isSeen, isState, rank } from "./model.ts";

export const CONFIRM = { worse: 2, better: 6 } as const;

export interface Pending { readonly dir: "worse" | "better"; readonly target: State; readonly count: number }
/** What is held of one component between runs. */
export interface Tracked { readonly state: Seen; readonly since: string; readonly pending: Pending | null }
export interface Change { readonly from: Seen | null; readonly to: State; readonly at: string }

export const isPending = (v: unknown): v is Pending => typeof v === "object" && v !== null && "dir" in v && "target" in v && "count" in v && (v.dir === "worse" || v.dir === "better") && isState(v.target) && typeof v.count === "number";
export const isTracked = (v: unknown): v is Tracked => typeof v === "object" && v !== null && "state" in v && "since" in v && "pending" in v && isSeen(v.state) && typeof v.since === "string" && (v.pending === null || isPending(v.pending));

/** One observation in. Returns the new tracked state and the change, if the state changed. */
// @satisfies 033-FR-004
export const step = (prev: Tracked | null, observed: Seen, at: string): { readonly next: Tracked; readonly change: Change | null } => {
  if (prev === null) return { next: { state: observed, since: at, pending: null }, change: observed === "unknown" ? null : { from: null, to: observed, at } };
  if (observed === "unknown") return { next: prev, change: null };
  if (prev.state === "unknown") return { next: { state: observed, since: at, pending: null }, change: { from: "unknown", to: observed, at } };
  if (observed === prev.state) return { next: { ...prev, pending: null }, change: null };
  const dir = rank(observed) > rank(prev.state) ? "worse" : "better";
  if (observed === "failed") return { next: { state: "failed", since: at, pending: null }, change: { from: prev.state, to: "failed", at } };
  const p = prev.pending;
  const same = p !== null && p.dir === dir;
  // milder of the worse ones, worst of the better ones: the machine never claims more than it saw every time
  const target: State = same ? (dir === "worse" ? (rank(observed) < rank(p.target) ? observed : p.target) : (rank(observed) > rank(p.target) ? observed : p.target)) : observed;
  const count = same ? p.count + 1 : 1;
  if (count >= CONFIRM[dir]) return { next: { state: target, since: at, pending: null }, change: target === prev.state ? null : { from: prev.state, to: target, at } };
  return { next: { ...prev, pending: { dir, target, count } }, change: null };
};
