// Spec: infra-ops/fcr-fleet/0001-fcr-fleet FR-024
/**
 * How a boot ended, judged from what the machine left on disk. Pure: it reads no file and sends nothing, so a test can say every case.
 *
 * @example
 * ```ts
 * judge({ cleanStop: undefined, lastBeat: { load1: 0.1, hottestC: 41 }, pstore: false }).kind; // "unclean-idle"
 * ```
 *
 * @module
 */

/** What the last heartbeat of the previous boot said. */
export type Beat = { readonly load1: number; readonly hottestC: number | undefined };

/** What was found at boot. `cleanStop` is the marker text a commanded shutdown writes; `lastBeat` is undefined on a machine that never beat. */
export type Evidence = { readonly cleanStop: string | undefined; readonly lastBeat: Beat | undefined; readonly pstore: boolean };

/** The ways a boot ends. */
export type Verdict =
  | { readonly kind: "first-boot" }
  | { readonly kind: "clean-stop"; readonly marker: string }
  | { readonly kind: "unclean-idle"; readonly beat: Beat }
  | { readonly kind: "unclean-busy"; readonly beat: Beat }
  | { readonly kind: "panic-or-oops" };

/** A load of 2 or more, or a part at 85 degrees or hotter, at the last beat. */
export const busy = (beat: Beat): boolean => beat.load1 >= 2 || (beat.hottestC !== undefined && beat.hottestC >= 85);

/** The verdict. A pstore record outranks everything, and a marker outranks a missing one. */
export const judge = (e: Evidence): Verdict => {
  if (e.pstore) return { kind: "panic-or-oops" };
  if (e.cleanStop !== undefined) return { kind: "clean-stop", marker: e.cleanStop };
  if (e.lastBeat === undefined) return { kind: "first-boot" };
  return busy(e.lastBeat) ? { kind: "unclean-busy", beat: e.lastBeat } : { kind: "unclean-idle", beat: e.lastBeat };
};

/** The sentence for a person or an agent. */
export const explain = (v: Verdict): string => {
  switch (v.kind) {
    case "first-boot": return "first boot of the record";
    case "clean-stop": return `a commanded stop: ${v.marker}`;
    case "unclean-idle": return `no stop marker and a quiet machine (load ${v.beat.load1}, hottest ${v.beat.hottestC ?? "unknown"} C): power loss or a hardware reset`;
    case "unclean-busy": return `no stop marker and a busy or hot machine (load ${v.beat.load1}, hottest ${v.beat.hottestC ?? "unknown"} C): a hang or overheating`;
    case "panic-or-oops": return "the kernel left a record in pstore: a panic or an oops";
  }
};

/** Whether a verdict is a reason to look at the machine. */
export const alarming = (v: Verdict): boolean => v.kind !== "first-boot" && v.kind !== "clean-stop";
