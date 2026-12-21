import type { Spec } from "../schema.ts";

export const spec013: Spec<never> = {
  number: "013",
  slug: "hostname",
  title: "Host name: physical hardware plus an index",
  ownersWords: [],
  blocks: [
    { kind: "paragraph", text: "Owner rule (2026-12-21): the default host name is the physical hardware with a `-NN` index, for example `asrock4x4-4800u-01`. It is chosen as early as possible so every email subject, body, log and telemetry record uses it." },
    {
      kind: "bullets",
      items: [
        "`device-oat suggest-name [N]` builds `<vendor><model>-<cpu model number>-<NN>` from DMI and the CPU name. Placeholder DMI strings (\"To Be Filled By O.E.M.\") are skipped (board name is used), (R)/(TM) marks and company suffixes are dropped, only `[a-z0-9-]`, at most 63 characters. Pure function in `src/install/hostname.ts`.",
        "The installer derives the suggestion before its first email, so even \"INSTALL NOT POSSIBLE\" mails carry it. Before the erase question it shows the name and waits 20 s: Enter accepts, typing another valid name replaces it. A stick file `device-oat/hostname` fixes the name without a question (unattended and numbered fleets).",
        "The index defaults to 01; the person changes it at the prompt (the stick cannot see other machines).",
        "The name is written to `/etc/hostname` and `/etc/hosts` of the installed system; mails, telemetry (`host.name`) and `top` already read the live host name.",
        "Fallback when nothing is recognisable: `device-NN`.",
      ],
    },
  ],
  requirements: {
  },
};
