/**
 * The compact readiness every fleet mail carries (spec 033 FR-005): the device state and each component's state as of the last run, read from the state file. Small on purpose: a mail about something else still tells a reader whether the machine is ready.
 *
 * @module
 */
import type { Json } from "../mail/fleet-message.ts";
import { COMPONENTS, STATES, type Component, type Seen } from "./model.ts";
import { readStore } from "./store.ts";

export interface ReadinessNow { readonly at: string; readonly overall: Seen; readonly components: readonly { readonly component: Component; readonly state: Seen }[] }

/** The state as of the last run, or null where there was none. */
export const readinessNow = (dir: string): ReadinessNow | null => {
  const s = readStore(dir);
  if (s.updatedAt === "") return null;
  return { at: s.updatedAt, overall: s.overall, components: COMPONENTS.flatMap((c) => { const t = s.components[c]; return t === undefined ? [] : [{ component: c, state: t.state }]; }) };
};

const seenSchema: Json = { enum: [...STATES, "unknown"] };
export const readinessNowSchema: { readonly [k: string]: Json } = { type: "object", additionalProperties: false, required: ["at", "overall", "components"], properties: { at: { type: "string" }, overall: seenSchema, components: { type: "array", items: { type: "object", additionalProperties: false, required: ["component", "state"], properties: { component: { enum: [...COMPONENTS] }, state: seenSchema } } } } };
