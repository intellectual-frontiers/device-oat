import type { Spec } from "../schema.ts";

export const spec016: Spec<never> = {
  number: "016",
  slug: "stick-flow",
  title: "Stick flow (owner, 2026-12-21; supersedes the READY-boot of spec 006) (RETIRED by spec 031)",
  ownersWords: [],
  blocks: [
    {
      kind: "numbered",
      items: [
        "Boot the stick; early email. 2. Suggest a name (spec 013), confirm or edit. 3. First disk: quick format, Debian 13 slim copied from the stick, latest updates applied, sshd. 4. Green end screen: \"MINIMAL SYSTEM INSTALLED, press any key to shut down, remove the stick now\"; INSTALL FINISHED email says the same; the machine powers off (key or 10 min). 5. Next power-on: tests and forensics start at once (`firstboot.done` is written by the installer, so there is no READY boot; the network and remote-manageability gates run inside the tests). 6. Verdict: REUSE restarts the machine, released, as a normal server; RETIRE (or anything else) powers it off.",
      ],
    },
    { kind: "paragraph", text: "Goal: a junior devops person or a non-technical person can do it from the emails and screens alone." },
    { kind: "heading", text: "Toolchain rule (owner, 2026-12-21)" },
    { kind: "paragraph", text: "All TypeScript is 7.1+ on Bun 1.5+, and glue uses Bun Shell (`$` from \"bun\") instead of shell scripts. State of play: the device-oat CLI is already TypeScript (compiled with Bun 1.5.0, tsc 7.1.2). Still shell: `image/build.sh` (live-build needs a shell and root chroot work; stays), `device-oat-installer` (runs on the live stick before the installed system exists; port to a TypeScript command using Bun Shell is a planned stage, to be done with a Hyper-V install test after each step), `forensics.sh` (fleet module copy, to be replaced by a TypeScript module with the compliance work, spec 015 S1)." },
  ],
  requirements: {
  },
};
