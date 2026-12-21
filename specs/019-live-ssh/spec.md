# 019 Remote view while the stick runs (owner, 2026-12-21)

"As soon as the stick starts can we have SSHd so that it's remotely accessible? We need you to be able to see servers as quickly as possible."

- FR-001: when `device-oat/watch.pub` is on the stick, the live system starts sshd at once with the account `s-device-oat`: key login only, no password, no shell, forced to read-only views (`installer-log`, `status`).
- FR-002: the screen (network wait and install start) and the INSTALL STARTED mail state the address and the exact `ssh` command. Without a watch key they say that remote view is not available.
