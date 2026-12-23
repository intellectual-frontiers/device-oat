#!/bin/sh
# device-ops-bootstrap.sh: run once as s-prime on a freshly installed machine.
# Installs device-ops from the public GitHub release (sha256 checked), then `install` and `ensure`,
# points the machine's own sendmail at the fleet mail relay, and runs a first interrogation.
# Safe to run again. Options: --account NAME --group G --home DIR (passed to install), --relay HOST:PORT,
# --mail-to ADDRESS, --mail-from ADDRESS, --release-url URL.
set -eu
REPO="intellectual-frontiers/device-ops"
URL="https://github.com/$REPO/releases/latest/download"
RELAY="smtp.fcr.erga.fyi:25"
MAIL_TO=""; MAIL_FROM=""; INSTALL_ARGS=""
while [ $# -gt 0 ]; do
  case "$1" in
    --account|--group|--home) INSTALL_ARGS="$INSTALL_ARGS $1 $2"; shift 2 ;;
    --relay) RELAY="$2"; shift 2 ;;
    --mail-to) MAIL_TO="$2"; shift 2 ;;
    --mail-from) MAIL_FROM="$2"; shift 2 ;;
    --release-url) URL="$2"; shift 2 ;;
    *) echo "unknown option $1" >&2; exit 64 ;;
  esac
done
[ "$(id -u)" -ne 0 ] || { echo "run as s-prime, not root" >&2; exit 1; }
sudo -v
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
curl -fsSL -o "$work/SHA256SUMS" "$URL/SHA256SUMS"
bin="$(awk '$2 ~ /^device-ops-.*-linux-x64$/ {print $2}' "$work/SHA256SUMS")"
[ -n "$bin" ] || { echo "no device-ops asset in SHA256SUMS" >&2; exit 1; }
curl -fsSL -o "$work/$bin" "$URL/$bin"
(cd "$work" && grep " $bin\$" SHA256SUMS | sha256sum -c -)
chmod +x "$work/$bin"
# shellcheck disable=SC2086
sudo "$work/$bin" install $INSTALL_ARGS
# Mail: the machine's own sendmail relays to the fleet mail server; device-ops only calls sendmail.
if ! command -v sendmail >/dev/null 2>&1; then
  host="${RELAY%:*}"
  sudo debconf-set-selections <<DEB
postfix postfix/main_mailer_type select Satellite system
postfix postfix/relayhost string [$host]:${RELAY#*:}
postfix postfix/mailname string $(hostname -f 2>/dev/null || hostname)
DEB
  sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y postfix
fi
[ -n "$MAIL_TO" ] || { [ -f "$HOME/mail.conf" ] || { printf 'Send device-ops mail to (address): '; read -r MAIL_TO; }; }
account_home="$(getent passwd "$(sed -n 's/^name=//p' /etc/device-ops/account 2>/dev/null | head -1 || true)" 2>/dev/null | cut -d: -f6 || true)"
[ -n "$account_home" ] || account_home="/home/s-device-ops"
conf="$account_home/.config/device-ops/mail.conf"
if [ -f "$HOME/mail.conf" ]; then sudo install -m 0600 "$HOME/mail.conf" "$conf"
elif [ -n "$MAIL_TO" ]; then
  printf 'MAIL_TO=%s\n%s' "$MAIL_TO" "${MAIL_FROM:+MAIL_FROM=$MAIL_FROM
}" | sudo tee "$conf" >/dev/null
fi
[ ! -f "$conf" ] || sudo chown "$(stat -c %U "$account_home")":"$(stat -c %G "$account_home")" "$conf"
sudo "$(ls "$account_home"/.local/bin/device-ops)" ensure
sudo -u "$(stat -c %U "$account_home")" "$account_home/.local/bin/device-ops" oat interrogate --no-email || true
echo "device-ops is installed: $account_home/.local/bin/device-ops"
