/** Arguments for `journalctl`: the controller's own units, ssh, and every kernel message of this boot. Options first, then match terms. */
export const logsArgs = (follow: boolean): readonly string[] => [
  "-b", "-p", "info", "--no-pager", ...(follow ? ["-f", "-n", "50"] : ["-n", "200"]),
  ...["device-oat-firstboot", "device-oat-otelcol", "device-oat-installer", "ssh"].map((u) => `_SYSTEMD_UNIT=${u}.service`),
  "+", "_TRANSPORT=kernel",
];
