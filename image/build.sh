#!/bin/bash
# image/build.sh: build device-oat.img, the installer stick image (Debian 13 live, UEFI + legacy BIOS), with Debian live-build.
# Run as root on Debian 13 or Ubuntu 24.04+ (about 8 GB free, internet). See ../README.md "Making the stick".
#   sudo ./image/build.sh        (from the repository root, after `bun install`)
# Environment: OAT_OUT (default ./out), OAT_BUILD_DIR (default ./image/build), OAT_MIRROR, OTELCOL_VERSION (default 0.130.0)
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/.." && pwd)
[ "$(id -u)" = 0 ] || { echo "run as root (sudo ./image/build.sh)" >&2; exit 1; }
for t in lb xorriso mksquashfs curl bun; do command -v $t >/dev/null || { echo "missing tool: $t (apt install live-build xorriso squashfs-tools curl; https://bun.sh)" >&2; exit 1; }; done
OUT=${OAT_OUT:-$ROOT/out}; B=${OAT_BUILD_DIR:-$HERE/build}; OV=${OTELCOL_VERSION:-0.130.0}
mkdir -p "$OUT"; rm -rf "$B"; mkdir -p "$B"
# 1. the controller, compiled to one file
( cd "$ROOT" && bun install --frozen-lockfile && bun run build )
# 2. the collector (cached in out/)
OC=$OUT/otelcol-contrib-$OV
[ -x "$OC" ] || { curl -fsSL "https://github.com/open-telemetry/opentelemetry-collector-releases/releases/download/v$OV/otelcol-contrib_${OV}_linux_amd64.tar.gz" | tar -xz -C "$OUT" otelcol-contrib && mv "$OUT/otelcol-contrib" "$OC"; }
# 3. osquery, pinned by version and sha256 (the build stops if the hash differs)
OQV=${OSQUERY_VERSION:-5.19.0}; OQSHA=${OSQUERY_SHA256:-b97b1fdc717c7aa6afad0e5af991e555d1316a65bcb79224549d8ac29b05af5f}
OQ=$OUT/osquery_${OQV}-1.linux_amd64.deb
[ -f "$OQ" ] || curl -fsSL -o "$OQ" "https://github.com/osquery/osquery/releases/download/$OQV/osquery_${OQV}-1.linux_amd64.deb"
echo "$OQSHA  $OQ" | sha256sum -c - || { echo "osquery package hash mismatch: refusing to build" >&2; exit 1; }
# 4. otel-tui (terminal viewer for OpenTelemetry data, Apache-2.0), pinned by version and sha256
OTV=${OTELTUI_VERSION:-0.7.6}; OTSHA=${OTELTUI_SHA256:-1fffba2004cc079e53ed30cf7f45103db0b498f46776233877b02ce85d2f5f0d}
OTT=$OUT/otel-tui_${OTV}_Linux_x86_64.tar.gz
[ -f "$OTT" ] || curl -fsSL -o "$OTT" "https://github.com/ymtdzzz/otel-tui/releases/download/v$OTV/otel-tui_Linux_x86_64.tar.gz"
echo "$OTSHA  $OTT" | sha256sum -c - || { echo "otel-tui hash mismatch: refusing to build" >&2; exit 1; }
cd "$B"
lb config --distribution trixie --architectures amd64 --linux-flavours amd64 \
  --archive-areas "main contrib non-free non-free-firmware" --parent-archive-areas "main contrib non-free non-free-firmware" \
  --binary-image iso-hybrid --iso-volume OAT --bootloaders "grub-efi,syslinux" --bootappend-live "boot=live components quiet splash=0 noeject" \
  --firmware-chroot false --firmware-binary false --debian-installer none --apt-indices false --apt-recommends false --security true --updates true \
  --memtest none --cache true \
  --mirror-bootstrap "${OAT_MIRROR:-http://deb.debian.org/debian}" --mirror-binary "${OAT_MIRROR:-http://deb.debian.org/debian}"

cp -a "$HERE/live/." config/
C=config/includes.chroot
install -d "$C/opt/device-oat/bin" "$C/opt/device-oat/otelcol" "$C/etc/device-oat"
install -m 0755 "$ROOT/dist/device-oat" "$C/opt/device-oat/bin/device-oat"
install -m 0755 "$OC" "$C/opt/device-oat/otelcol/otelcol-contrib"
install -d "$C/opt/device-oat/otel-tui"; tar -xzf "$OTT" -C "$C/opt/device-oat/otel-tui" otel-tui LICENSE; chmod 0755 "$C/opt/device-oat/otel-tui/otel-tui"
install -m 0644 "$ROOT/deploy/otelcol/config.yaml" "$C/etc/device-oat/otelcol.yaml"
install -d "$C/etc/osquery" config/packages.chroot
install -m 0644 "$ROOT/deploy/osquery/osquery.conf" "$C/etc/osquery/osquery.conf"
install -m 0644 "$ROOT/deploy/osquery/osquery.flags" "$C/etc/osquery/osquery.flags"
cp "$OQ" config/packages.chroot/
date +%s > "$C/etc/device-oat/build-epoch"   # lower bound for the clock: some machines boot with a clock in 2009

lb build 2>&1 | tee "$OUT/build.log"

# ---- stick image: one FAT32 partition holding the live tree, bootable by BIOS (syslinux) and UEFI (grub-efi) ----
# A plain FAT32 volume means Windows can read it and edit device-oat/mail.conf directly, and reports land on it.
# (live-build's own "hdd" type cannot carry the UEFI loader, so the image is assembled here from its binary tree.)
T=$B/binary
# MemTest86+ (installed in the chroot by the package list) runs without an OS: put it on the stick for the boot menus
mkdir -p "$T/boot/memtest"; cp -f "$B"/chroot/boot/memtest86+*.bin "$B"/chroot/boot/memtest86+*.efi "$T/boot/memtest/" 2>/dev/null || echo "WARNING: memtest86+ files not found in the chroot" >&2
for t in python3 mkfs.vfat mcopy syslinux; do command -v $t >/dev/null || { echo "missing tool: $t (apt install python3 dosfstools mtools syslinux)" >&2; exit 1; }; done
MBR=/usr/lib/syslinux/mbr/mbr.bin; [ -r $MBR ] || MBR=/usr/lib/SYSLINUX/mbr.bin
content_mb=$(du -sm "$T" | cut -f1)
size_mb=$(( content_mb + 600 )); [ $size_mb -lt 1536 ] && size_mb=1536      # room for reports: ~600 MB free
img=$OUT/device-oat.img; rm -f "$img"; truncate -s ${size_mb}M "$img"
python3 - "$img" <<'PY'      # one active FAT32 (LBA) partition from sector 2048 to the end
import struct, sys, os
p = sys.argv[1]; sectors = os.path.getsize(p) // 512 - 2048
ent = struct.pack('<B3sB3sII', 0x80, b'\xfe\xff\xff', 0x0c, b'\xfe\xff\xff', 2048, sectors)
with open(p, 'r+b') as f:
    f.seek(446); f.write(ent); f.seek(510); f.write(b'\x55\xaa')
PY
dd if=$MBR of="$img" bs=440 count=1 conv=notrunc status=none
mkfs.vfat --offset 2048 -F 32 -n OAT "$img" > /dev/null
export MTOOLS_SKIP_CHECK=1
# Syslinux wants its files in /syslinux; everything else is the live tree as built.
mmd -i "$img@@1048576" ::syslinux
for f in "$T"/isolinux/*; do
  n=$(basename "$f"); [ "$n" = isolinux.bin ] && continue; [ "$n" = isolinux.cfg ] && n=syslinux.cfg
  mcopy -i "$img@@1048576" -o "$f" "::syslinux/$n"
done
for f in "$T"/*; do
  [ "$(basename "$f")" = isolinux ] && continue
  mcopy -i "$img@@1048576" -s -p -o "$f" ::
done
syslinux --offset 1048576 --install --directory /syslinux "$img"
mmd -i "$img@@1048576" ::device-oat ::device-oat/reports
printf 'Put mail.conf (see mail.conf.example) in this folder before booting. It is copied to the machine for the run and deleted from it at the end.\n' > "$B/README.txt"
mcopy -i "$img@@1048576" -o "$B/README.txt" ::device-oat/README.txt
mcopy -i "$img@@1048576" -o "$ROOT/deploy/mail.conf.example" ::device-oat/mail.conf.example
( cd "$OUT" && sha256sum device-oat.img > device-oat.img.sha256 )
# the hybrid ISO is also kept, for virtual machines and CD/DVD use
mv ./*.iso "$OUT/device-oat.iso"
echo "built $OUT/device-oat.img (${size_mb} MB stick image) and $OUT/device-oat.iso"
