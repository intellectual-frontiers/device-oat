#!/bin/bash
# Runs as root at the first boot (device-ops-first-boot.service): tells the fleet inbox the machine is up, then runs the bootstrap as s-prime
# with a sudo rule that exists only while it runs, and tells the inbox how it went. Retried by systemd until it succeeds.
set -u
done_file=/var/lib/device-ops-first-boot-done; log=/var/log/device-ops-first-boot.log; rule=/etc/sudoers.d/zz-first-boot
[ ! -f "$done_file" ] || exit 0
mail=/usr/local/sbin/device-ops-first-boot-mail
"$mail" "FIRST BOOT" || true
printf 's-prime ALL=(ALL) NOPASSWD: ALL\n' > "$rule"; chmod 440 "$rule"
trap 'rm -f "$rule"' EXIT
if runuser -u s-prime -- env HOME=/home/s-prime sh -c 'cd "$HOME" && ./device-ops-bootstrap.sh' > "$log" 2>&1; then
  touch "$done_file"
  "$mail" "INSTALL FINISHED" "$log" || true
  rm -f /etc/issue.d/device-ops.issue /etc/systemd/system/device-ops-first-boot.service /usr/local/sbin/device-ops-first-boot /usr/local/sbin/device-ops-first-boot-mail
  systemctl daemon-reload 2>/dev/null || true
else
  [ -f /var/lib/device-ops-first-boot-failed-mailed ] || { "$mail" "INSTALL FAILED" "$log" && touch /var/lib/device-ops-first-boot-failed-mailed; } || true
  exit 1
fi
