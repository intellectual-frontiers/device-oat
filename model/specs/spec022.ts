import type { Spec } from "../schema.ts";

/** Requirement ids of spec 022. The spec must have exactly these. */
export type Spec022Requirements =
  | "022-FR-001"
  | "022-FR-002"
  | "022-FR-003"
  | "022-FR-004"
  | "022-FR-005"
  | "022-FR-006"
  | "022-FR-007"
  | "022-FR-008";

export const spec022: Spec<Spec022Requirements> = {
  number: "022",
  slug: "fast-burn-in",
  title: "Fast burn-in: a 15-minute verdict, a long soak only when needed",
  ownersWords: [
    { date: "2026-12-21", words: "proceed with all of these and tell me when I can rebuild all three boxes using the new sticks" },
  ],
  blocks: [
  ],
  requirements: {
    "022-FR-001": { text: "stop on first proof: the fast tier holds full load only until the CPU temperature has settled (slope under 0.5 C/min over 3 minutes, after at least 7 minutes), with a hard cap of 15 minutes; a machine that gets too hot is ended at once by the heat governor." },
    "022-FR-002": { text: "in the fast tier CPU stress, memory test and disk reads run together from the start instead of one after the other." },
    "022-FR-003": { text: "the fast tier reads the SMART data first, then only the first and last 2% of each disk plus about 300 random 16 MiB regions, never a whole-disk pass; reads only." },
    "022-FR-004": { text: "memory is tested while the CPU is hot (memtester instances over separate regions of RAM, running beside the CPU stress and stressapptest random-address traffic), not in a separate cold pass." },
    "022-FR-005": { text: "the heat-up curve (rise per minute over the first 3 minutes, settled temperature) is recorded in heat-curve.json and compared with known-good machines of the same CPU model from model/heat-baselines.ts; more than 8 C hotter or rising over 50% faster is a heat-outlier warning. With no baseline the curve is only recorded." },
    "022-FR-006": { text: "two tiers: the fast tier sends the verdict mail; a machine with REUSE WITH CAUTION or a heat outlier gets a marker, and `device-ops oat soak` (cron, 02:17 daily) runs the long standard soak at up to 75% load and sends a second verdict mail. Machines with a clean fast verdict get no soak." },
    "022-FR-007": { text: "what the disk already proves is not re-tested: a disk with SMART passed, no sector or CRC errors and either wear under 20% or over 500 power-on hours gets a third of the random regions." },
    "022-FR-008": { text: "network is exercised in the fast tier: link speed and error counters read before and after, and a transfer to the mail relay. NOT BUILT: no network load generator yet." },
  },
};
