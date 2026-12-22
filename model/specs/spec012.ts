import type { Spec } from "../schema.ts";

/** Requirement ids of spec 012. The spec must have exactly these. */
export type Spec012Requirements =
  | "012-R1"
  | "012-R2"
  | "012-R3"
  | "012-R4"
  | "012-R5"
  | "012-R6";

export const spec012: Spec<Spec012Requirements> = {
  number: "012",
  slug: "after-the-verdict",
  title: "After the verdict (RETIRED by spec 031)",
  ownersWords: [{ date: "2026-12-21", words: "Once a test has finished with a good result, the machine should start like a normal machine, not like device-oat. device-oat exists to answer \"put it into use\" or \"retire / wipe it\"." }],
  blocks: [
    { kind: "paragraph", text: "RETIRED by spec 031 (owner, 2026-12-22): a machine is no longer released from a console dashboard, because device-oat runs on an installed system. This text stays as the record." },
    { kind: "heading", text: "Rules" },
    { kind: "requirements" },
  ],
  requirements: {
    "012-R1": { text: "After a REUSE verdict (REUSE, REUSE WITH CAUTION, REUSE NEW DISK) the machine is **released**: `/var/device-oat/released` is written and the console dashboard (`device-oat-top.service`, `ConditionPathExists=!/var/device-oat/released`) no longer starts. The console shows a normal login prompt with a banner (`/etc/issue.d/20-device-oat.issue`): the verdict, `device-oat report`, `sudo device-oat retest`." },
    "012-R2": { text: "SSH, the s-device-oat watch login and the weekly check stay. Nothing re-tests and nothing powers the machine off at boot." },
    "012-R3": { text: "After a RETIRE or unstable verdict the dashboard stays and shows the verdict in red; the machine stays on. A wipe is a separate stick entry (spec 010)." },
    "012-R4": { text: "`q` on the console dashboard of a finished machine stops the dashboard and starts a login prompt on tty1. During a test it does nothing (a test is never stopped from the console)." },
    "012-R5": { text: "`device-oat release` releases a machine by hand (also for machines finished before this rule: the finished-boot path releases them automatically). `device-oat retest` forgets the verdict and markers; the next start runs the whole acceptance again." },
    "012-R6": { text: "The verdict mail still goes out first and the machine still powers off after it (power off means finished); only later starts are normal." },
  },
};
