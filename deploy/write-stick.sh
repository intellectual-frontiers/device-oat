#!/bin/bash
# write-stick.sh <device-oat.img> </dev/sdX> [--apply] [--mail-conf FILE] [--watch-key FILE.pub]   (Linux or macOS-with-/dev/rdiskN; run as root)
set -euo pipefail
iso=${1:?usage: write-stick.sh device-oat.img /dev/sdX [--apply] [--mail-conf FILE]}; dev=${2:?device}; shift 2
apply=0; mailconf=''
while [ $# -gt 0 ]; do case $1 in --apply) apply=1;; --mail-conf) mailconf=$2; shift;; --watch-key) watchkey=$2; shift;; esac; shift; done
[ -f "$iso" ] && [ -b "$dev" ] || { echo "need an image file and a block device" >&2; exit 1; }
[ -f "$iso.sha256" ] && (cd "$(dirname "$iso")" && sha256sum -c "$(basename "$iso").sha256")
name=${dev#/dev/}
[ "$(cat /sys/block/"$name"/removable 2>/dev/null || echo 0)" = 1 ] || udevadm info -q property -n "$dev" | grep -q 'ID_BUS=usb' || { echo "$dev is not a removable/USB disk: refusing" >&2; exit 1; }
size=$(blockdev --getsize64 "$dev"); [ "$size" -le $((256*1024**3)) ] || { echo "$dev is over 256 GB: refusing" >&2; exit 1; }
if findmnt -rno SOURCE | grep -q "^$dev"; then echo "$dev has mounted partitions (is it your system disk?): refusing" >&2; exit 1; fi
echo "Target $dev  $(lsblk -dno MODEL,SIZE "$dev")  ALL DATA WILL BE ERASED"
[ $apply = 1 ] || { echo "PLAN ONLY: add --apply to write"; exit 2; }
dd if="$iso" of="$dev" bs=4M conv=fsync status=progress
sync; partprobe "$dev" || true; sleep 2
partprobe "$dev"; sleep 2
part=$(lsblk -lnpo NAME "$dev" | sed -n 2p)
if [ -n "$mailconf" ]; then m=$(mktemp -d); mount "$part" "$m"; cp "$mailconf" "$m/device-oat/mail.conf"; umount "$m"; rmdir "$m"; echo "mail.conf copied"; fi
if [ -n "${watchkey:-}" ]; then m=$(mktemp -d); mount "$part" "$m"; cp "$watchkey" "$m/device-oat/watch.pub"; umount "$m"; rmdir "$m"; echo "watch.pub copied"; fi
echo "Done."
