# debian-slim-fcr: the fleet installer stick

A plain Debian 13 installer image that leaves one sudo user, `s-prime`, and `device-ops-bootstrap.sh` in its home.

- `s-prime` and `root` start with the password `changeme`, expired: both must be changed at first login. `root` works on the console only (sshd refuses it).
- The installer asks which disk to use and shows its own wipe confirmation; it never picks a disk for you. Ethernet with DHCP, UTC.
- `./device-ops-bootstrap.sh` installs `device-ops` from the public GitHub release (sha256 checked), runs `install` and `ensure`, points the machine's own `sendmail` (postfix satellite) at the fleet relay `smtp.fcr.erga.fyi:25`, writes `mail.conf` and runs a first `device-ops oat interrogate`. It is safe to run again. Options: `--mail-to`, `--mail-from`, `--relay`, `--account/--group/--home`.

Build the image (needs `xorriso`, `cpio`, `openssl`, Bun):

    bun make-iso.ts --iso debian-13-netinst.iso --sha512 <hex from debian.org> --out device-ops-debian-13.iso [--mail-conf mail.conf]

Write the image to a stick with `dd`, Rufus or balenaEtcher. Nothing in the image is a secret: the default password is the expired `changeme`, and a `mail.conf` you pass in holds addresses only.
