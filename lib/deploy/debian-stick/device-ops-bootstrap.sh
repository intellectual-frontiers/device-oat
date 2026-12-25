#!/bin/sh
# device-ops-bootstrap.sh: run once as s-prime on a freshly installed machine.
# Installs device-ops from the public GitHub release (sha256 checked), then `install` and `ensure`,
# points the machine's own sendmail at the mail relay the stick carries (or --relay), and runs a first interrogation.
# Safe to run again. Options: --account NAME --group G --home DIR (passed to install), --relay HOST:PORT,
# --authorize-key "ssh-ed25519 AAAA... comment" (a PUBLIC key allowed to log in as s-prime; repeatable), --mail-to ADDRESS, --mail-from ADDRESS, --hostname NAME (default: proposed-hostname in this folder), --release-url URL.
set -eu
REPO="intellectual-frontiers/device-ops"
URL="https://github.com/$REPO/releases/latest/download"
RELAY=""
OPERATOR=""; KEYS=""; MAIL_TO=""; MAIL_FROM=""; INSTALL_ARGS=""; HOSTNAME_WANTED=""
while [ $# -gt 0 ]; do
  case "$1" in
    --account|--group|--home) INSTALL_ARGS="$INSTALL_ARGS $1 $2"; shift 2 ;;
    --authorize-key) KEYS="$KEYS$2
"; shift 2 ;;
    --relay) RELAY="$2"; shift 2 ;;
    --operator) OPERATOR="$2"; shift 2 ;;
    --mail-to) MAIL_TO="$2"; shift 2 ;;
    --mail-from) MAIL_FROM="$2"; shift 2 ;;
    --hostname) HOSTNAME_WANTED="$2"; shift 2 ;;
    --release-url) URL="$2"; shift 2 ;;
    *) echo "unknown option $1" >&2; exit 64 ;;
  esac
done
[ "$(id -u)" -ne 0 ] || { echo "run as s-prime, not root" >&2; exit 1; }
sudo -n true 2>/dev/null || sudo -v   # `sudo -v` asks for a password while any rule of the user (the sudo group) lacks NOPASSWD, even when the first-boot rule has it
if [ -n "$KEYS" ]; then
  mkdir -p "$HOME/.ssh"; chmod 700 "$HOME/.ssh"; touch "$HOME/.ssh/authorized_keys"; chmod 600 "$HOME/.ssh/authorized_keys"
  printf '%b' "$KEYS" | while IFS= read -r k; do [ -z "$k" ] || grep -qxF "$k" "$HOME/.ssh/authorized_keys" || echo "$k" >> "$HOME/.ssh/authorized_keys"; done
fi
[ -n "$HOSTNAME_WANTED" ] || { [ -f "$HOME/proposed-hostname" ] && HOSTNAME_WANTED="$(cat "$HOME/proposed-hostname")"; } || true
if [ -n "$HOSTNAME_WANTED" ] && [ "$(hostname)" != "$HOSTNAME_WANTED" ]; then
  sudo sed -i "/^127\\.0\\.1\\.1/d" /etc/hosts
  echo "127.0.1.1 $HOSTNAME_WANTED" | sudo tee -a /etc/hosts >/dev/null
  sudo hostnamectl set-hostname "$HOSTNAME_WANTED"
fi
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
curl -fsSL -o "$work/SHA256SUMS" "$URL/SHA256SUMS"
bin="$(awk '$2 ~ /^device-ops-.*-linux-x64$/ {print $2}' "$work/SHA256SUMS")"
[ -n "$bin" ] || { echo "no device-ops asset in SHA256SUMS" >&2; exit 1; }
pgdbp="$(awk '$2 ~ /^device-pgdbp-.*-linux-x64$/ {print $2}' "$work/SHA256SUMS")"
[ -n "$pgdbp" ] || { echo "no device-pgdbp asset in SHA256SUMS" >&2; exit 1; }
for f in "$bin" "$pgdbp"; do curl -fsSL -o "$work/$f" "$URL/$f"; done
(cd "$work" && grep -E " ($bin|$pgdbp)\$" SHA256SUMS | sha256sum -c -)
chmod +x "$work/$bin" "$work/$pgdbp"
# shellcheck disable=SC2086
sudo "$work/$bin" install --from "$work" $INSTALL_ARGS
# A box that trusts a fleet key lets that login upgrade device-ops without a password (this one command only).
[ ! -s "$HOME/.ssh/authorized_keys" ] || sudo "$work/$bin" sudoers --allow-upgrade "$(id -un)"
# An operator login the stick carries (~/operator is its name, ~/operator.keys its public keys): key-only SSH, any command as root without a password.
[ -n "$OPERATOR" ] || { [ -f "$HOME/operator" ] && OPERATOR="$(tr -d '\r\n ' < "$HOME/operator")"; } || true
if [ -n "$OPERATOR" ] && [ -f "$HOME/operator.keys" ]; then
  case "$OPERATOR" in s-[a-z0-9_-]*) ;; *) echo "the operator login must start with s-" >&2; exit 64 ;; esac
  id -u "$OPERATOR" >/dev/null 2>&1 || sudo useradd --create-home --shell /bin/bash "$OPERATOR"
  sudo install -d -m 700 -o "$OPERATOR" -g "$OPERATOR" "/home/$OPERATOR/.ssh"
  sudo install -m 600 -o "$OPERATOR" -g "$OPERATOR" "$HOME/operator.keys" "/home/$OPERATOR/.ssh/authorized_keys"
  sudo passwd -l "$OPERATOR" >/dev/null
  printf '%s ALL=(ALL) NOPASSWD: ALL\n' "$OPERATOR" | sudo tee "/etc/sudoers.d/$OPERATOR-operator" >/dev/null
  sudo chmod 440 "/etc/sudoers.d/$OPERATOR-operator"; sudo visudo -cf "/etc/sudoers.d/$OPERATOR-operator" >/dev/null
fi
# Mail: the machine's own sendmail relays to the mail relay given by --relay or carried on the stick (~/relay); device-ops only calls sendmail.
[ -n "$RELAY" ] || { [ -f "$HOME/relay" ] && RELAY="$(tr -d '\r\n ' < "$HOME/relay")"; } || true
[ -n "$RELAY" ] || echo "no mail relay given (--relay HOST:PORT, or build the stick with --relay): device-ops mail waits in its outbox" >&2
if [ ! -x /usr/sbin/sendmail ] && [ -n "$RELAY" ]; then
  host="${RELAY%:*}"
  sudo debconf-set-selections <<DEB
postfix postfix/main_mailer_type select Satellite system
postfix postfix/relayhost string [$host]:${RELAY#*:}
postfix postfix/mailname string $(hostname)
DEB
  sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y postfix
fi
# postfix's smtp client runs chrooted with a copy of resolv.conf taken at its start; one taken before the network came up fails every name until postfix restarts (a box missed its power-cycle mail that way)
if [ -x /usr/sbin/postconf ] && sudo postconf -F 'smtp/unix/chroot' >/dev/null 2>&1; then sudo postconf -F 'smtp/unix/chroot=n' && sudo systemctl reload postfix 2>/dev/null || true; fi
[ -n "$MAIL_TO" ] || { [ -f "$HOME/mail-to" ] && MAIL_TO="$(tr -d '\r\n ' < "$HOME/mail-to")"; } || true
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
sudo "$work/$bin" ensure --from "$work"
sudo -u "$(stat -c %U "$account_home")" "$account_home/.local/bin/device-ops" oat interrogate --no-email || true
echo "device-ops is installed: $account_home/.local/bin/device-ops"
# the login banner told a first login what to do; it is done now
sudo rm -f /etc/issue.d/device-ops.issue

