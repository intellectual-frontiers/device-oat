/** Arguments for `journalctl`: only the controller's own test/telemetry units of this boot (not ssh, not the kernel: those fill the view with noise;
 *  the kernel log is in `device-ops oat bundle`). Options first, then match terms. */
export const logsArgs = (follow: boolean): readonly string[] => [
  "-b", "-p", "info", "--no-pager", ...(follow ? ["-f", "-n", "50"] : ["-n", "200"]),
  ...["otelcol-contrib", "osqueryd"].map((u) => `_SYSTEMD_UNIT=${u}.service`),
];
