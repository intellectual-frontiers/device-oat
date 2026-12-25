#!/bin/bash
# Runs as root at the first boot (device-ops-first-boot.service): tells the fleet inbox the machine is up, then runs the bootstrap as s-prime
# with a sudo rule that exists only while it runs, and tells the inbox how it went. Retried by systemd until it succeeds.
set -u
done_file=/var/lib/device-ops-first-boot-done; log=/var/log/device-ops-first-boot.log; rule=/etc/sudoers.d/zz-first-boot
[ ! -f "$done_file" ] || exit 0
mail=/usr/local/sbin/device-ops-first-boot-mail
issue=/etc/issue.d/device-ops.issue; motd=/etc/motd.d/10-device-ops
# what a person at the console or on an SSH login sees, kept current: started, failed (with why, retrying) or gone when done
say() { mkdir -p /etc/issue.d /etc/motd.d; printf 'device-ops setup: %s\n(live: journalctl -u device-ops-first-boot -f   log: /var/log/device-ops-first-boot.log)\n' "$1" | tee "$issue" > "$motd"; }
say "setting up, started $(date +%H:%M) (the fleet inbox gets FIRST BOOT now and INSTALL FINISHED or INSTALL FAILED at the end)"
"$mail" "FIRST BOOT" || true
printf 'Defaults:s-prime !authenticate\ns-prime ALL=(ALL) NOPASSWD: ALL\n' > "$rule"; chmod 440 "$rule"
trap 'rm -f "$rule"' EXIT
if runuser -u s-prime -- env HOME=/home/s-prime sh -c 'cd "$HOME" && ./device-ops-bootstrap.sh' > "$log" 2>&1; then
  touch "$done_file"
  "$mail" "INSTALL FINISHED" "$log" || true
  rm -f "$issue" "$motd" /etc/systemd/system/device-ops-first-boot.service /usr/local/sbin/device-ops-first-boot /usr/local/sbin/device-ops-first-boot-mail
  systemctl daemon-reload 2>/dev/null || true
else
  say "FAILED at $(date +%H:%M): $(grep -v '^$' "$log" | tail -1 | cut -c1-120); trying again in 2 minutes"
  [ -f /var/lib/device-ops-first-boot-failed-mailed ] || { "$mail" "INSTALL FAILED" "$log" && touch /var/lib/device-ops-first-boot-failed-mailed; } || true
  exit 1
fi
