#!/bin/bash
# Runs as root at the first boot, before any bootstrap: mails the fleet inbox that the machine is up, with how to log in and what the machine is.
# It speaks plain SMTP to the relay carried on the stick (relay, mail-to in /home/s-prime) and needs nothing installed. The bootstrap removes it.
# device-ops-first-boot-mail [LABEL [FILE]]: LABEL is FIRST BOOT (default), INSTALL FINISHED or INSTALL FAILED; FILE's last lines go into the body.
set -u
label="${1:-FIRST BOOT}"; extra="${2:-}"
home="${FIRST_BOOT_HOME:-/home/s-prime}"; sent="${FIRST_BOOT_SENT:-/var/lib/device-ops-first-boot-sent}"
[ "$label" != "FIRST BOOT" ] || [ ! -f "$sent" ] || exit 0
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
case "$label" in
  "INSTALL FINISHED") what="device-ops is installed and the machine has set itself up."; kind="install-finished"; sev="info"; ntype="device.progress.status"; ncat="status"; nact="none"; nign="true"; npur="A progress or milestone notice from the machine's tests or install." ;;
  "INSTALL FAILED") what="the first-boot setup failed and will be tried again."; kind="install-failed"; sev="bad"; ntype="device.problem.alert"; ncat="alert"; nact="act"; nign="false"; npur="Something is wrong on this machine and needs a person to look." ;;
  *) what="the machine is up for the first time and is setting itself up."; kind="first-boot"; sev="info"; ntype="device.progress.status"; ncat="status"; nact="none"; nign="true"; npur="A progress or milestone notice from the machine's tests or install." ;;
esac
tailtxt=""; if [ -n "$extra" ] && [ -f "$extra" ]; then tailtxt="$(printf '\n\nLast lines of the setup log:\n%s' "$(tail -n 25 "$extra")")"; fi
body="$(printf 'The machine says: %s\n\nName: %s\nAddresses: %s\nHardware: %s %s (serial %s, BIOS %s)\nCPU: %s, memory %s\nDisks:\n%s\nSSH host key (ed25519): %s\n\nLog in with the fleet key: ssh s-prime@%s (the console login s-prime has the password changeme, changed at the first login).%s\n' "$what" "$host" "$addrs" "$vendor" "$model" "$serial" "$bios" "$cpu" "$mem" "$disks" "$fp" "$first" "$tailtxt")"
jb="$(printf '%s' "$body" | j)"; jw="$(printf '%s' "$what" | j)"
al="$(for a in $addrs; do printf '"%s",' "$a"; done | sed 's/,$//')"
json="{\"schema\":\"fleet-message\",\"schemaVersion\":2,\"messageId\":\"$id\",\"kind\":\"$kind\",\"label\":\"$label\",\"severity\":\"$sev\",\"nature\":{\"type\":\"$ntype\",\"category\":\"$ncat\",\"purpose\":\"$npur\",\"action\":\"$nact\",\"audience\":\"any\",\"safeToIgnore\":$nign,\"safeToReprocess\":true},\"correlation\":{\"subject\":{\"kind\":\"device\",\"name\":\"$host\",\"machineId\":\"$mid\"},\"conversationId\":\"$mid:first-boot\",\"relatesTo\":null,\"runId\":null},\"queuedAt\":\"$now\",\"sentAt\":\"$now\",\"source\":{\"program\":\"device-ops\",\"version\":\"first-boot\"},\"machine\":{\"machineId\":\"$mid\",\"name\":\"$host\",\"addresses\":[$al],\"model\":\"$vendor $model\",\"serial\":\"$serial\",\"mac\":\"$mac\",\"bios\":\"$bios\",\"sshHostKeyFingerprint\":\"$fp\"},\"summary\":{\"what\":\"$jw\",\"steps\":[]},\"body\":\"$jb\",\"data\":{}}"
b="=_firstboot_$id"
msg="$(printf 'From: device-ops@%s\r\nTo: %s\r\nSubject: [Device OAT] %s | %s | %s\r\nMessage-ID: <%s@device-ops>\r\nDate: %s\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="%s"\r\n\r\n--%s\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n%s\r\n--%s\r\nContent-Type: application/json; name="fleet-message.json"\r\nContent-Disposition: attachment; filename="fleet-message.json"\r\n\r\n%s\r\n--%s--\r\n' "$host" "$to" "$label" "$host" "$first" "$id" "$(date -R)" "$b" "$b" "$body" "$b" "$json" "$b")"
exec 3<>"/dev/tcp/${relay%:*}/${relay#*:}" || exit 1
rd() { IFS= read -r -t 20 line <&3 || exit 1; }
say() { printf '%s\r\n' "$1" >&3; rd; while [ "${line:3:1}" = "-" ]; do rd; done; case "$line" in 2*|3*) ;; *) exit 1 ;; esac; }
rd; say "HELO $host"; say "MAIL FROM:<device-ops@$host>"; say "RCPT TO:<$to>"; say "DATA"
printf '%s\r\n.\r\n' "$msg" >&3; rd; case "$line" in 2*) ;; *) exit 1 ;; esac
printf 'QUIT\r\n' >&3; [ "$label" != "FIRST BOOT" ] || touch "$sent"
