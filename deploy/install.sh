#!/bin/sh
# Install device-oat permanently on this machine: /opt/device-oat, /etc/device-oat, /var/device-oat. Run as root from the repository.
set -eu
[ "$(id -u)" = 0 ] || { echo "run as root (sudo ./deploy/install.sh)" >&2; exit 1; }
command -v bun >/dev/null || { echo "bun 1.4+ is required to build (https://bun.sh)" >&2; exit 1; }
cd "$(dirname "$0")/.."
bun install --frozen-lockfile
bun run build
install -d -m 0755 /opt/device-oat/bin /var/device-oat/runs /var/device-oat/otel /var/device-oat/reports
install -d -m 0750 /etc/device-oat
install -m 0755 dist/device-oat /opt/device-oat/bin/device-oat
ln -sf /opt/device-oat/bin/device-oat /usr/local/bin/device-oat
[ -e /etc/device-oat/mail.conf ] || { install -m 0600 deploy/mail.conf.example /etc/device-oat/mail.conf; echo "edit /etc/device-oat/mail.conf to enable email"; }
echo "installed: $(device-oat version)"
