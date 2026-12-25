# debian-stick: the installer stick

A plain Debian 13 installer image that leaves one sudo user, `s-prime`, and `device-ops-bootstrap.sh` in its home.

- `s-prime` and `root` start with the password `changeme`, expired: both must be changed at first login. `root` works on the console only (sshd refuses it).
- The installer asks which disk to use when there are several and always shows its own "write the changes to disks?" question (default No); it never answers it for you. Choose the first menu entry (Enter): it installs unattended apart from that question. Ethernet with DHCP, UTC.
- `./device-ops-bootstrap.sh` installs `device-ops` from the public GitHub release (sha256 checked), runs `install` and `ensure`, points the machine's own `sendmail` (postfix satellite) at the mail relay the image carries (`make-iso.ts --relay HOST:PORT`) or `--relay`, writes `mail.conf` and runs a first `device-ops oat interrogate`. It is safe to run again. Options: `--authorize-key "ssh-ed25519 ..."` (a public key allowed to log in as `s-prime`; the image can carry keys with `--authorized-keys FILE`), `--mail-to`, `--mail-from`, `--relay`, `--account/--group/--home`.

Build the image (needs `xorriso`, `cpio`, `isolinux`, `openssl`, Bun):

    bun make-iso.ts --iso debian-13-netinst.iso --sha512 <hex from debian.org> --out device-ops-debian-13.iso [--mail-conf mail.conf] [--authorized-keys keys.pub]

Write the image to a stick with `dd`, Rufus or balenaEtcher. Nothing in the image is a secret: the default password is the expired `changeme`, and a `mail.conf` you pass in holds addresses only.

## At the installer

- Press Enter on the first menu entry. With one internal disk the installer goes straight to its "write the changes to disks?" question (default No). The stick itself is never offered as a target.
- With two or more internal disks it first shows the partitioning methods: choose "Guided - use entire disk", then pick the disk by its size and model, then confirm. Other disks are left untouched (tested).
- After the reboot log in on the console as `s-prime` with `changeme`, change the password when asked, and run `./device-ops-bootstrap.sh`.

## Fleet key and upgrades

When the image carries public keys (`--authorized-keys`) or the bootstrap is given `--authorize-key`, the bootstrap also runs `sudo device-ops sudoers --allow-upgrade s-prime`. That writes `/etc/sudoers.d/device-ops-upgrade` with one line: `s-prime` may run `/usr/local/bin/device-ops root upgrade`, `root test-now` and `root status` without a password, and nothing else. The program is the root-owned copy, so only root can change what runs. Remove the file to take the permission away.

## The name and the first-boot mail

- **The host name is computed when the install runs**, from the machine's own DMI vendor and model: `<vendor>-<model>-NN` (corporate suffixes such as Inc or Limited dropped; a placeholder such as "To Be Filled By O.E.M." falls back to the board, then to `device-host`). `device-name.sh` is carried in the installer's initrd; the installer uses it for the DHCP lease, and the last step takes the first NN the local DNS does not know. Nothing is fixed in `preseed.cfg`. To override it, build the stick with `--hostname NAME`.
- **The first boot sets the machine up by itself.** Build the stick with `--relay HOST:PORT` and `--mail-to ADDRESS`. When the machine first comes up with a network, `device-ops-first-boot` (a systemd service) mails the fleet inbox a typed `FIRST BOOT` message (name, addresses, hardware, disks, SSH host key), then runs the bootstrap as `s-prime` with a sudo rule that exists only while it runs, then mails `INSTALL FINISHED` (or `INSTALL FAILED` with the last lines of its log, once; it is retried every two minutes). The bootstrap removes the console notice, and the service removes itself. Nobody has to log in. The mail is plain SMTP to the relay, so it needs nothing installed.

## Acceptance of a stick install

After the first boot, from the machine that holds the fleet key: `ssh s-prime@NAME hostname` must answer with the computed name without a password (the installer writes `~s-prime/.ssh/authorized_keys` from `device-ops/authorized_keys`, mode 600 in a 700 folder); the fleet inbox must hold `FIRST BOOT` and then `INSTALL FINISHED`; the console notice must be gone.
