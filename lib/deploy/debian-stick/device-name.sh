#!/bin/sh
# Prints this machine's name, <vendor>-<model>-NN, computed from its own hardware (DMI) when the install runs; nothing is fixed in the preseed.
# device-name.sh            -> the name with NN 01 (what the installer is told before the network is up)
# device-name.sh --probe    -> the first NN whose name the local DNS does not know yet (01 when DNS cannot be asked)
# DMI_DIR overrides /sys/class/dmi/id (the tests use it).
dmi="${DMI_DIR:-/sys/class/dmi/id}"
field() { [ -r "$dmi/$1" ] && tr -d '\r\n' < "$dmi/$1" || true; }
words() {   # lower-case, letters and digits only, corporate suffixes dropped
  tr 'A-Z' 'a-z' | tr -c 'a-z0-9\n' '-' | sed 's/--*/-/g;s/^-//;s/-$//' | tr '-' '\n' \
    | grep -vxE '(inc|ltd|limited|corp|corporation|co|company|llc|gmbh|ag|sa|plc)' | tr '\n' '-' | sed 's/-$//'
}
placeholder() { case "$1" in "") return 0 ;; *to-be-filled*|*default-string*|*system-manufacturer*|*system-product-name*|*not-specified*|*o-e-m*|*unknown*|*none) return 0 ;; esac; return 1; }
vendor="$(field sys_vendor | words)"; model="$(field product_name | words)"
placeholder "$vendor" && vendor="$(field board_vendor | words)"
placeholder "$model" && model="$(field board_name | words)"
placeholder "$vendor" && vendor="device"
placeholder "$model" && model="host"
base="$(printf '%s-%s' "$vendor" "$model" | cut -c1-56 | sed 's/-$//')"
nn=01
if [ "$1" = "--probe" ] && command -v nslookup >/dev/null 2>&1; then
  i=1
  while [ "$i" -le 99 ]; do
    c="$(printf '%02d' "$i")"
    if nslookup "$base-$c" >/dev/null 2>&1; then i=$((i + 1)); else nn="$c"; break; fi
  done
fi
printf '%s-%s\n' "$base" "$nn"
