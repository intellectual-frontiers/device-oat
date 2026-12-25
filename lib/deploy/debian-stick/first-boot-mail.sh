#!/bin/bash
# Runs as root at the first boot, before any bootstrap: mails the fleet inbox that the machine is up, with how to log in and what the machine is.
# It speaks plain SMTP to the relay carried on the stick (relay, mail-to in /home/s-prime) and needs nothing installed. The bootstrap removes it.
set -u
home="${FIRST_BOOT_HOME:-/home/s-prime}"; sent="${FIRST_BOOT_SENT:-/var/lib/device-ops-first-boot-sent}"
[ ! -f "$sent" ] || exit 0
[ -f "$home/relay" ] && [ -f "$home/mail-to" ] || exit 0
relay="$(tr -d '\r\n ' < "$home/relay")"; to="$(tr -d '\r\n ' < "$home/mail-to")"
host="$(hostname)"; addrs="$(hostname -I 2>/dev/null | tr -s ' ' | sed 's/ $//')"; first="${addrs%% *}"
[ -n "$first" ] || exit 1
vendor="$(cat /sys/class/dmi/id/sys_vendor 2>/dev/null)"; model="$(cat /sys/class/dmi/id/product_name 2>/dev/null)"; serial="$(cat /sys/class/dmi/id/product_serial 2>/dev/null)"; bios="$(cat /sys/class/dmi/id/bios_version 2>/dev/null)"
mac="$(cat /sys/class/net/$(ip route show default 2>/dev/null | sed -n 's/.* dev \([^ ]*\).*/\1/p' | head -1)/address 2>/dev/null)"
fp="$(ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub 2>/dev/null | awk '{print $2}')"
mid="$(cat /etc/machine-id)"; cpu="$(sed -n 's/^model name[^:]*: //p' /proc/cpuinfo | head -1)"; mem="$(awk '/MemTotal/{printf "%.0f GiB", $2/1048576}' /proc/meminfo)"
disks="$(lsblk -dno NAME,SIZE,MODEL 2>/dev/null | grep -v '^loop\|^sr' | sed 's/  */ /g')"
now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"; id="$(cat /proc/sys/kernel/random/uuid)"
j() { sed 's/\\/\\\\/g; s/"/\\"/g' | awk 'BEGIN{ORS="\\n"}{print}' | sed 's/\\n$//'; }
body="$(printf 'The machine is up for the first time and has not been set up yet.\n\nName: %s\nAddresses: %s\nHardware: %s %s (serial %s, BIOS %s)\nCPU: %s, memory %s\nDisks:\n%s\nSSH host key (ed25519): %s\n\nTo set it up, log in and run the bootstrap:\n  ssh s-prime@%s     (password changeme, changed at the first login)\n  ./device-ops-bootstrap.sh --hostname %s --mail-to %s\n' "$host" "$addrs" "$vendor" "$model" "$serial" "$bios" "$cpu" "$mem" "$disks" "$fp" "$first" "$host" "$to")"
jb="$(printf '%s' "$body" | j)"
json="{\"schema\":\"fleet-message\",\"schemaVersion\":2,\"messageId\":\"$id\",\"kind\":\"first-boot\",\"label\":\"FIRST BOOT\",\"severity\":\"info\",\"nature\":{\"type\":\"device.progress.status\",\"category\":\"status\",\"purpose\":\"A progress or milestone notice from the machine's tests or install.\",\"action\":\"none\",\"audience\":\"any\",\"safeToIgnore\":true,\"safeToReprocess\":true},\"correlation\":{\"subject\":{\"kind\":\"device\",\"name\":\"$host\",\"machineId\":\"$mid\"},\"conversationId\":\"$mid:first-boot\",\"relatesTo\":null,\"runId\":null},\"queuedAt\":\"$now\",\"sentAt\":\"$now\",\"source\":{\"program\":\"device-ops\",\"version\":\"first-boot\"},\"machine\":{\"machineId\":\"$mid\",\"name\":\"$host\",\"addresses\":[$(for a in $addrs; do printf '"%s",' "$a"; done | sed 's/,$//')],\"model\":\"$vendor $model\",\"serial\":\"$serial\",\"mac\":\"$mac\",\"bios\":\"$bios\",\"sshHostKeyFingerprint\":\"$fp\"},\"summary\":{\"what\":\"$host is up for the first time at $first and has not been set up yet\",\"steps\":[\"ssh s-prime@$first\",\"./device-ops-bootstrap.sh --hostname $host --mail-to $to\"]},\"body\":\"$jb\",\"data\":{}}"
b="=_firstboot_$id"
msg="$(printf 'From: device-ops@%s\r\nTo: %s\r\nSubject: [Device OAT] FIRST BOOT | %s | %s\r\nMessage-ID: <%s@device-ops>\r\nDate: %s\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="%s"\r\n\r\n--%s\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n%s\r\n--%s\r\nContent-Type: application/json; name="fleet-message.json"\r\nContent-Disposition: attachment; filename="fleet-message.json"\r\n\r\n%s\r\n--%s--\r\n' "$host" "$to" "$host" "$first" "$id" "$(date -R)" "$b" "$b" "$body" "$b" "$json" "$b")"
exec 3<>"/dev/tcp/${relay%:*}/${relay#*:}" || exit 1
rd() { IFS= read -r -t 20 line <&3 || exit 1; }
say() { printf '%s\r\n' "$1" >&3; rd; while [ "${line:3:1}" = "-" ]; do rd; done; case "$line" in 2*|3*) ;; *) exit 1 ;; esac; }
rd; say "HELO $host"; say "MAIL FROM:<device-ops@$host>"; say "RCPT TO:<$to>"; say "DATA"
printf '%s\r\n.\r\n' "$msg" >&3; rd; case "$line" in 2*) ;; *) exit 1 ;; esac
printf 'QUIT\r\n' >&3; touch "$sent"
