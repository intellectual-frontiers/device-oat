import type { Spec } from "../schema.ts";

/** Requirement ids of spec 017. The spec must have exactly these. */
export type Spec017Requirements =
  | "017-FR-001"
  | "017-FR-002"
  | "017-FR-003";

export const spec017: Spec<Spec017Requirements> = {
  number: "017",
  slug: "transparent-steps",
  title: "Transparent steps",
  ownersWords: [
    { date: "2026-12-21", words: "Every step that takes more than 15 seconds must be shown on screen, so I never sit and wonder." },
  ],
  blocks: [
  ],
  requirements: {
    "017-FR-001": { text: "every installer step that can take longer than 15 seconds runs through `long`, which shows what it is doing, the elapsed seconds, progress where measurable, what is normal, and what to do if nothing changes, refreshed every 3 seconds." },
    "017-FR-002": { text: "the first start and the test phases show a progress line at least every 15 seconds while a step runs." },
    "017-FR-003": { text: "a check fails when the installer calls a known long-running command (`unsquashfs`, `mkfs.ext4`, `grub-install`, `update-grub`, `apt-get`, `dd`) outside `long`." },
  },
};
