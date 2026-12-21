#!/usr/bin/env bash
# (device-oat copy of the fleet module; only change: FCR_SKIP="F7 F9" skips steps.)
# Forensic logging for any FCR Linux host (and the device-oat image). Idempotent. FCR Fleet.
# Purpose: after a crash, freeze or power loss, an AI agent can tell WHICH of them happened from files
# that survive the event, in OpenTelemetry log shape, stored locally and forwarded to the fleet
# collector when one answers.
#
#   sudo bash linux-forensics.conf.runbook.sh            # check: changes nothing, prints OK/PLAN
#   sudo bash linux-forensics.conf.runbook.sh apply      # applies only steps that are not OK
#
# Exit code: 0 = all OK, 2 = changes planned, 1 = a step failed.
# No secrets here. Collector address is data in /etc/fcr/forensics.env (OTLP_ENDPOINT=, empty = local only).
#
# STEPS
#   F1 journald persistent, fsync every 1 s, 500 MB cap     undo: rm /etc/systemd/journald.conf.d/fcr-forensics.conf; systemctl restart systemd-journald
#   F2 heartbeat + last-gasp writer (every 10 s, fsync)      undo: systemctl disable --now fcr-heartbeat.timer; rm the unit files and /usr/local/sbin/fcr-heartbeat
#   F3 boot ledger (previous boot clean or unclean)          undo: systemctl disable fcr-bootledger.service; rm its files
#   F4 clean-stop marker on shutdown                         undo: systemctl disable fcr-cleanstop.service; rm its files
#   F5 hardware watchdog fed by systemd (RuntimeWatchdogSec) undo: rm /etc/systemd/system.conf.d/fcr-watchdog.conf; reboot
#   F6 pstore crash logs saved at boot (part of F3 script)   (check only)
#   F7 OTLP collector config + forward when reachable        undo: rm /etc/fcr/otelcol-forensics.yaml
#   F8 osquery snapshot every 15 min and at boot             undo: systemctl disable --now fcr-osq.timer; rm its files
#   F9 read-only account s-forensics, key-only, allow-list   undo: userdel s-forensics; rm /etc/ssh/sshd_config.d/fcr-forensics.conf
#   F10 (opt-in, FCR_FORENSICS_AUDIT=1) auditd exec and power-event rules, netconsole target from env
#
# Heartbeat verdicts (fcr-forensics-verdict): the ledger tells the cases apart.
#   clean-stop line present            -> commanded shutdown or reboot
#   no clean-stop, last beat load low  -> power loss or hardware reset (suspect PSU, cable, firmware)
#   no clean-stop, last beat load high or temp climbing -> hang or overheat
#   pstore record present              -> kernel panic or oops, text saved
set -u
MODE="${1:-check}"
export D=/var/lib/fcr-forensics
LEDGER=$D/ledger.jsonl
BEATS=$D/heartbeat.jsonl
ENVF=/etc/fcr/forensics.env
BIN=/usr/local/sbin
UD=/etc/systemd/system
[ "$(id -u)" -eq 0 ] || { echo "run as root (sudo)"; exit 1; }
RC=0
step() {  # step ID TITLE TESTFN SETFN UNDO   (SETFN "-" = check only)
  local id=$1 title=$2 t=$3 s=$4 undo=$5 st
  case " ${FCR_SKIP:-} " in *" $id "*) printf '[SKIPPED] %s %s (FCR_SKIP)\n' "$id" "$title"; return;; esac
  if $t >/dev/null 2>&1; then st=OK
  elif [ "$s" = - ]; then st=FAILED; RC=1
  elif [ "$MODE" != apply ]; then st=PLAN; [ $RC -lt 2 ] && RC=2
  elif $s && $t >/dev/null 2>&1; then st=CHANGED
  else st=FAILED; RC=1
  fi
  printf '[%-7s] %s %s\n' "$st" "$id" "$title"
  [ "$st" = OK ] || [ "$s" = - ] || printf '          undo: %s\n' "$undo"
}
# file_is PATH <<content : true when PATH equals the wanted text
put() { mkdir -p "$(dirname "$1")"; cat > "$1"; chmod "${2:-0644}" "$1"; }
same() { [ -f "$1" ] && [ "$(cat "$1")" = "$(want_$2)" ]; }
systemd_up() { [ -d /run/systemd/system ]; }

# ---- F1 journald
want_jd() { printf '%s\n' '# FCR forensics F1' '[Journal]' 'Storage=persistent' 'SyncIntervalSec=1s' 'SystemMaxUse=500M' 'RateLimitIntervalSec=0' 'ForwardToSyslog=no'; }
t_jd() { same /etc/systemd/journald.conf.d/fcr-forensics.conf jd && [ -d /var/log/journal ]; }
s_jd() { mkdir -p /var/log/journal && want_jd | put /etc/systemd/journald.conf.d/fcr-forensics.conf && { ! systemd_up || systemctl restart systemd-journald; }; }

# ---- F2 heartbeat
want_hb() { cat <<'EOF'
#!/usr/bin/env bash
# fcr-heartbeat: one OpenTelemetry-shaped log record per run, appended and fsynced. Written by fleet runbook.
export D=/var/lib/fcr-forensics; mkdir -p "$D"
read -r l1 l5 l15 _ < /proc/loadavg
temp=""; for z in /sys/class/thermal/thermal_zone*/temp; do [ -r "$z" ] && temp="$temp$(( $(cat "$z") / 1000 )),"; done
mem=$(awk '/MemAvailable/{print $2}' /proc/meminfo)
up=$(cut -d' ' -f1 /proc/uptime)
bid=$(cat /proc/sys/kernel/random/boot_id)
host=$(hostname)
printf '{"timeUnixNano":"%s000000000","severityText":"INFO","body":"heartbeat","resource":{"host.name":"%s","boot.id":"%s"},"attributes":{"event":"heartbeat","load1":%s,"load5":%s,"temps_c":"%s","mem_avail_kb":%s,"uptime_s":%s}}\n' \
  "$(date +%s)" "$host" "$bid" "$l1" "$l5" "${temp%,}" "${mem:-0}" "$up" >> "$D/heartbeat.jsonl"
sync -f "$D/heartbeat.jsonl" 2>/dev/null || sync
# keep the last 20000 records (about 55 h)
n=$(wc -l < "$D/heartbeat.jsonl"); [ "$n" -gt 24000 ] && { tail -n 20000 "$D/heartbeat.jsonl" > "$D/heartbeat.new" && mv -f "$D/heartbeat.new" "$D/heartbeat.jsonl"; }
exit 0
EOF
}
want_hbs() { printf '%s\n' '[Unit]' 'Description=FCR forensic heartbeat' '[Service]' 'Type=oneshot' "ExecStart=$BIN/fcr-heartbeat" 'Nice=10' 'IOSchedulingClass=idle'; }
want_hbt() { printf '%s\n' '[Unit]' 'Description=FCR forensic heartbeat every 10 s' '[Timer]' 'OnBootSec=5' 'OnUnitActiveSec=10' 'AccuracySec=1s' '[Install]' 'WantedBy=timers.target'; }
t_hb() { same $BIN/fcr-heartbeat hb && same $UD/fcr-heartbeat.service hbs && same $UD/fcr-heartbeat.timer hbt && { ! systemd_up || systemctl is-enabled -q fcr-heartbeat.timer; }; }
s_hb() { want_hb | put $BIN/fcr-heartbeat 0755 && want_hbs | put $UD/fcr-heartbeat.service && want_hbt | put $UD/fcr-heartbeat.timer && mkdir -p $D && { ! systemd_up || { systemctl daemon-reload && systemctl enable --now -q fcr-heartbeat.timer; }; }; }

# ---- F3 boot ledger (+ pstore save, F6) and verdict tool
want_bl() { cat <<'EOF'
#!/usr/bin/env bash
# fcr-bootledger: at boot, decide how the previous boot ended and record it as one JSON line.
export D=/var/lib/fcr-forensics; mkdir -p "$D"; L="$D/ledger.jsonl"
prev=$(tail -n 1 "$D/heartbeat.jsonl" 2>/dev/null)
stop=$(cat "$D/clean-stop" 2>/dev/null)
verdict=first-boot; why=""
if [ -n "$prev" ] || [ -n "$stop" ]; then
  if [ -n "$stop" ]; then verdict=clean-stop; why="$stop"
  else
    load=$(printf '%s' "$prev" | sed -n 's/.*"load1":\([0-9.]*\).*/\1/p')
    temp=$(printf '%s' "$prev" | sed -n 's/.*"temps_c":"\([0-9,]*\)".*/\1/p' | tr ',' '\n' | sort -n | tail -n 1)
    if awk -v l="${load:-0}" 'BEGIN{exit !(l>=2)}'; then verdict=unclean-busy; why="no stop marker; last load1=$load temp=${temp:-?}C: hang or overheat likely"
    else verdict=unclean-idle; why="no stop marker; last load1=${load:-?} temp=${temp:-?}C: power loss or hardware reset likely"; fi
  fi
fi
# pstore: copy and clear kernel crash records
saved=0
if ls /sys/fs/pstore/* >/dev/null 2>&1; then mkdir -p "$D/pstore/$(date +%s)" && cp -a /sys/fs/pstore/. "$D/pstore/$(ls "$D/pstore" | tail -n 1)/" 2>/dev/null && saved=1 && rm -f /sys/fs/pstore/* 2>/dev/null; [ $saved = 1 ] && { verdict="panic-or-oops"; why="pstore records saved in $D/pstore"; }; fi
rm -f "$D/clean-stop"
printf '{"timeUnixNano":"%s000000000","severityText":"%s","body":"boot ledger","resource":{"host.name":"%s","boot.id":"%s"},"attributes":{"event":"boot","previous_boot":"%s","reason":"%s","kernel":"%s","cmdline":"%s"}}\n' \
  "$(date +%s)" "$([ "$verdict" = clean-stop ] || [ "$verdict" = first-boot ] && echo INFO || echo ERROR)" "$(hostname)" "$(cat /proc/sys/kernel/random/boot_id)" "$verdict" "$(printf '%s' "$why" | sed 's/"/\\"/g')" "$(uname -r)" "$(sed 's/"/\\"/g' /proc/cmdline)" >> "$L"
sync -f "$L" 2>/dev/null || sync
exit 0
EOF
}
want_bls() { printf '%s\n' '[Unit]' 'Description=FCR boot ledger (how did the previous boot end)' 'After=local-fs.target' '[Service]' 'Type=oneshot' "ExecStart=$BIN/fcr-bootledger" 'RemainAfterExit=yes' '[Install]' 'WantedBy=multi-user.target'; }
want_vd() { cat <<'EOF'
#!/usr/bin/env bash
# fcr-forensics-verdict: print the last 10 boot ledger lines and the last 5 heartbeats (read-only).
export D=/var/lib/fcr-forensics
echo "== boot ledger =="; tail -n 10 "$D/ledger.jsonl" 2>/dev/null
echo "== last heartbeats =="; tail -n 5 "$D/heartbeat.jsonl" 2>/dev/null
EOF
}
t_bl() { same $BIN/fcr-bootledger bl && same $UD/fcr-bootledger.service bls && same $BIN/fcr-forensics-verdict vd && { ! systemd_up || systemctl is-enabled -q fcr-bootledger.service; }; }
s_bl() { want_bl | put $BIN/fcr-bootledger 0755 && want_vd | put $BIN/fcr-forensics-verdict 0755 && want_bls | put $UD/fcr-bootledger.service && { ! systemd_up || { systemctl daemon-reload && systemctl enable -q fcr-bootledger.service; }; }; }

# ---- F4 clean stop marker (runs only on shutdown, reboot, poweroff)
want_cs() { printf '%s\n' '[Unit]' 'Description=FCR clean-stop marker' 'DefaultDependencies=no' 'Before=shutdown.target umount.target final.target' 'Conflicts=reboot.target' '[Service]' 'Type=oneshot' 'RemainAfterExit=yes' 'ExecStart=/bin/true' "ExecStop=/bin/sh -c 'mkdir -p $D; if systemctl list-jobs 2>/dev/null | grep -q reboot; then k=reboot; elif systemctl list-jobs 2>/dev/null | grep -q poweroff; then k=poweroff; else k=shutdown; fi; echo \"commanded \$k at \$(date -Is)\" > $D/clean-stop; sync'" '[Install]' 'WantedBy=sysinit.target'; }
t_cs() { same $UD/fcr-cleanstop.service cs && { ! systemd_up || systemctl is-enabled -q fcr-cleanstop.service; }; }
s_cs() { want_cs | put $UD/fcr-cleanstop.service && { ! systemd_up || { systemctl daemon-reload && systemctl enable -q fcr-cleanstop.service && systemctl start fcr-cleanstop.service; }; }; }

# ---- F5 hardware watchdog (takes effect after next boot/exec)
want_wd() { printf '%s\n' '# FCR forensics F5' '[Manager]' 'RuntimeWatchdogSec=30s' 'RebootWatchdogSec=2min' 'WatchdogDevice=/dev/watchdog'; }
t_wd() { same /etc/systemd/system.conf.d/fcr-watchdog.conf wd; }
s_wd() { want_wd | put /etc/systemd/system.conf.d/fcr-watchdog.conf && { ! systemd_up || systemctl daemon-reexec; }; }

# ---- F7 OTLP forward (config only; the collector binary is the host's otelcol-contrib package)
want_oc() { cat <<'EOF'
# FCR forensics F7: tail the local OTel-shaped JSONL and journald; keep them locally; forward to the fleet collector.
# OTLP_ENDPOINT comes from /etc/fcr/forensics.env (empty: nothing is exported, files still kept).
receivers:
  filelog:
    include: [/var/lib/fcr-forensics/heartbeat.jsonl, /var/lib/fcr-forensics/ledger.jsonl, /var/lib/fcr-forensics/osquery.jsonl]
    storage: file_storage
    operators: [{type: json_parser}]
  journald:
    storage: file_storage
    priority: info
extensions:
  file_storage: {directory: /var/lib/fcr-forensics/otel-state}
exporters:
  otlphttp:
    endpoint: ${env:OTLP_ENDPOINT}
    tls: {insecure_skip_verify: false}
    sending_queue: {enabled: true, storage: file_storage}
    retry_on_failure: {enabled: true, max_elapsed_time: 0}
  file:
    path: /var/lib/fcr-forensics/otel-local.jsonl
    rotation: {max_megabytes: 50, max_backups: 5}
service:
  extensions: [file_storage]
  pipelines:
    logs: {receivers: [filelog, journald], exporters: [file, otlphttp]}
EOF
}
want_env() { printf '%s\n' '# FCR forensics: fleet collector. Empty = local only. Set to http://fcr-monitor-01.erga.fyi:4318 once it exists.' 'OTLP_ENDPOINT=' '# Opt-in F10: FCR_FORENSICS_AUDIT=1 ; NETCONSOLE_TARGET=6665@10.0.0.2/eth0,6666@10.0.0.9/aa:bb:cc:dd:ee:ff' 'FCR_FORENSICS_AUDIT=0'; }
t_oc() { same /etc/fcr/otelcol-forensics.yaml oc && [ -f $ENVF ]; }
s_oc() { want_oc | put /etc/fcr/otelcol-forensics.yaml && { [ -f $ENVF ] || want_env | put $ENVF; }; }

# ---- F8 osquery snapshot
want_oq() { cat <<'EOF'
#!/usr/bin/env bash
# fcr-osq: one snapshot of what is running, as a JSON line (skipped when osquery is not installed).
command -v osqueryi >/dev/null || exit 0
export D=/var/lib/fcr-forensics; mkdir -p "$D"
q() { osqueryi --json "$1" 2>/dev/null | tr -d '\n'; }
printf '{"timeUnixNano":"%s000000000","body":"osquery snapshot","resource":{"host.name":"%s"},"attributes":{"event":"osquery","listening":%s,"logged_in":%s,"top_procs":%s,"users":%s,"sudoers_groups":%s,"ssh_keys":%s,"packages_n":%s,"kernel_modules_n":%s,"mounts":%s}}\n' \
 "$(date +%s)" "$(hostname)" "$(q 'select pid,port,address from listening_ports where port!=0')" "$(q 'select user,host,time from logged_in_users')" "$(q 'select pid,name,resident_size from processes order by resident_size desc limit 10')" \
 "$(q 'select username,uid,shell from users where shell not like "%nologin" and shell not like "%false"')" "$(q 'select * from sudoers')" "$(q 'select uid,key_file from authorized_keys')" "$(q 'select count(*) as n from deb_packages' | sed 's/.*"n":"\([0-9]*\)".*/\1/;s/^$/0/')" "$(q 'select count(*) as n from kernel_modules' | sed 's/.*"n":"\([0-9]*\)".*/\1/;s/^$/0/')" "$(q 'select device,path,type from mounts')" >> "$D/osquery.jsonl"
EOF
}
want_oqs() { printf '%s\n' '[Unit]' 'Description=FCR osquery snapshot' '[Service]' 'Type=oneshot' "ExecStart=$BIN/fcr-osq" 'Nice=15'; }
want_oqt() { printf '%s\n' '[Unit]' 'Description=FCR osquery snapshot every 15 min' '[Timer]' 'OnBootSec=90' 'OnUnitActiveSec=15min' '[Install]' 'WantedBy=timers.target'; }
t_oq() { same $BIN/fcr-osq oq && same $UD/fcr-osq.service oqs && same $UD/fcr-osq.timer oqt && { ! systemd_up || systemctl is-enabled -q fcr-osq.timer; }; }
s_oq() { want_oq | put $BIN/fcr-osq 0755 && want_oqs | put $UD/fcr-osq.service && want_oqt | put $UD/fcr-osq.timer && { ! systemd_up || { systemctl daemon-reload && systemctl enable --now -q fcr-osq.timer; }; }; }

# ---- F9 read-only AI account
want_ai() { cat <<'EOF'
#!/usr/bin/env bash
# fcr-forensics-shell: the only command s-forensics may run over SSH.
case "${SSH_ORIGINAL_COMMAND:-}" in
  status)  /usr/local/sbin/fcr-forensics-verdict ;;
  ledger)  tail -n 200 /var/lib/fcr-forensics/ledger.jsonl ;;
  beats)   tail -n 360 /var/lib/fcr-forensics/heartbeat.jsonl ;;
  osq)     tail -n 4 /var/lib/fcr-forensics/osquery.jsonl ;;
  journal) journalctl -b -1 -n 500 --no-pager -o json 2>/dev/null ;;
  bundle)  tar -C /var/lib/fcr-forensics -czf - --exclude=otel-state . ;;
  *) echo "allowed: status ledger beats osq journal bundle"; exit 2 ;;
esac
EOF
}
want_sshd() { printf '%s\n' '# FCR forensics F9' 'Match User s-forensics' '  PasswordAuthentication no' '  AuthenticationMethods publickey' '  ForceCommand /usr/local/sbin/fcr-forensics-shell' '  AllowTcpForwarding no' '  X11Forwarding no' '  PermitTTY no'; }
t_ai() { id s-forensics >/dev/null && same $BIN/fcr-forensics-shell ai && same /etc/ssh/sshd_config.d/fcr-forensics.conf sshd && ! sudo -l -U s-forensics 2>/dev/null | grep -q 'may run'; }
s_ai() { id s-forensics >/dev/null 2>&1 || useradd -m -s /bin/bash s-forensics; passwd -l s-forensics >/dev/null 2>&1; usermod -aG systemd-journal s-forensics 2>/dev/null
  want_ai | put $BIN/fcr-forensics-shell 0755 && want_sshd | put /etc/ssh/sshd_config.d/fcr-forensics.conf && mkdir -p /home/s-forensics/.ssh && : >> /home/s-forensics/.ssh/authorized_keys && chown -R s-forensics: /home/s-forensics/.ssh && chmod 0700 /home/s-forensics/.ssh && chmod 0600 /home/s-forensics/.ssh/authorized_keys && { ! systemd_up || systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true; }; }

# ---- F10 opt-in: auditd rules (FCR_FORENSICS_AUDIT=1) and netconsole (NETCONSOLE_TARGET=ip:port:mac in forensics.env)
want_au() { printf '%s\n' '# FCR forensics F10: process starts, power events, identity changes (SOC 2 CC6/CC7 evidence)' '-a always,exit -F arch=b64 -S execve -k fcr_exec' '-w /etc/systemd/logind.conf -p wa -k fcr_power' '-w /run/systemd/shutdown -p wa -k fcr_power' '-w /etc/passwd -p wa -k fcr_identity' '-w /etc/sudoers -p wa -k fcr_identity' '-w /etc/ssh/sshd_config -p wa -k fcr_identity'; }
want_nc() { . $ENVF 2>/dev/null; printf '%s\n' '# FCR forensics F10: kernel messages over UDP at the moment of a panic (target from /etc/fcr/forensics.env)' "options netconsole netconsole=${NETCONSOLE_TARGET:-}"; }
t_au() { [ -f $ENVF ] && . $ENVF
  { [ "${FCR_FORENSICS_AUDIT:-0}" != 1 ] || same /etc/audit/rules.d/fcr-forensics.rules au; } && { [ -z "${NETCONSOLE_TARGET:-}" ] || same /etc/modprobe.d/fcr-netconsole.conf nc; }; }
s_au() { [ -f $ENVF ] && . $ENVF
  if [ "${FCR_FORENSICS_AUDIT:-0}" = 1 ]; then want_au | put /etc/audit/rules.d/fcr-forensics.rules && { ! command -v augenrules >/dev/null || augenrules --load >/dev/null 2>&1 || true; }; fi
  if [ -n "${NETCONSOLE_TARGET:-}" ]; then want_nc | put /etc/modprobe.d/fcr-netconsole.conf && echo netconsole > /etc/modules-load.d/fcr-netconsole.conf; fi; }

step F1 "journald persistent, fsync every 1 s, 500 MB cap" t_jd s_jd "rm /etc/systemd/journald.conf.d/fcr-forensics.conf; systemctl restart systemd-journald"
step F2 "heartbeat every 10 s (OTel log shape, fsynced) in $BEATS" t_hb s_hb "systemctl disable --now fcr-heartbeat.timer; rm $BIN/fcr-heartbeat $UD/fcr-heartbeat.*"
step F3 "boot ledger: previous boot clean/unclean/panic, pstore saved, in $LEDGER" t_bl s_bl "systemctl disable fcr-bootledger; rm $BIN/fcr-bootledger $BIN/fcr-forensics-verdict $UD/fcr-bootledger.service"
step F4 "clean-stop marker written only by a commanded shutdown or reboot" t_cs s_cs "systemctl disable --now fcr-cleanstop; rm $UD/fcr-cleanstop.service"
step F5 "hardware watchdog fed by systemd (30 s)" t_wd s_wd "rm /etc/systemd/system.conf.d/fcr-watchdog.conf; systemctl daemon-reexec"
step F7 "OTLP config: local files always, forward to OTLP_ENDPOINT when set and reachable" t_oc s_oc "rm /etc/fcr/otelcol-forensics.yaml $ENVF"
step F8 "osquery snapshot every 15 min into osquery.jsonl" t_oq s_oq "systemctl disable --now fcr-osq.timer; rm $BIN/fcr-osq $UD/fcr-osq.*"
step F9 "read-only account s-forensics: key-only, no sudo, allow-list status/ledger/beats/osq/journal/bundle" t_ai s_ai "userdel -r s-forensics; rm /etc/ssh/sshd_config.d/fcr-forensics.conf $BIN/fcr-forensics-shell"
step F10 "opt-in: auditd rules (FCR_FORENSICS_AUDIT=1) and netconsole (NETCONSOLE_TARGET set), both from forensics.env; OK when off" t_au s_au "rm /etc/audit/rules.d/fcr-forensics.rules /etc/modprobe.d/fcr-netconsole.conf /etc/modules-load.d/fcr-netconsole.conf; augenrules --load"
exit $RC
