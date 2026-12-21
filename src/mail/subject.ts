/** Subject lines sort and scan in an inbox: what happened first, then the machine's chosen name (never a model or serial), then its address. The mail prefix "[Device OAT] " is added when sending. */
export const subjectFor = (label: string, host: string, addrs: readonly string[]): string => `${label} | ${host.trim() || "unnamed"} | ${addrs[0] ?? "{ip}"}`;
