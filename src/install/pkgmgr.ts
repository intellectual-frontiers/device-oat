// @satisfies 031-FR-011
/** The package managers device-ops and device-ops work with, as data: how each refreshes, lists what is waiting, and upgrades. The same on every distribution that has one of them. */
export interface Manager {
  readonly name: "apt" | "dnf" | "zypper" | "pacman";
  readonly program: string;
  readonly refresh: readonly string[] | null;
  readonly pending: readonly string[];                     // lists what an upgrade would change
  readonly pendingLine: RegExp;                            // one match per package in that listing
  readonly upgrade: readonly string[];
  readonly env: readonly string[];
}

export const managers: readonly Manager[] = [
  { name: "apt", program: "apt-get", refresh: ["apt-get", "update"], pending: ["apt-get", "-s", "upgrade"], pendingLine: /^Inst /gm, upgrade: ["apt-get", "-y", "-o", "Dpkg::Options::=--force-confold", "-o", "Dpkg::Options::=--force-confdef", "upgrade"], env: ["DEBIAN_FRONTEND=noninteractive", "LC_ALL=C"] },
  { name: "dnf", program: "dnf", refresh: ["dnf", "-y", "makecache"], pending: ["dnf", "-q", "check-update"], pendingLine: /^[A-Za-z0-9_.+-]+\.[A-Za-z0-9_]+\s+\S+\s+\S+\s*$/gm, upgrade: ["dnf", "-y", "upgrade"], env: ["LC_ALL=C"] },
  { name: "zypper", program: "zypper", refresh: ["zypper", "--non-interactive", "refresh"], pending: ["zypper", "--non-interactive", "list-updates"], pendingLine: /^v \|/gm, upgrade: ["zypper", "--non-interactive", "update"], env: ["LC_ALL=C"] },
  { name: "pacman", program: "pacman", refresh: null, pending: ["pacman", "-Qu"], pendingLine: /^\S+ \S+ -> \S+/gm, upgrade: ["pacman", "-Syu", "--noconfirm"], env: ["LC_ALL=C"] },
];

/** The first manager whose program the machine has. */
export const detectManager = (has: (program: string) => boolean): Manager | null => managers.find((m) => has(m.program)) ?? null;

/** How many packages a listing says are waiting. Pure. */
export const countPending = (m: Manager, listing: string): number => (listing.match(m.pendingLine) ?? []).length;
