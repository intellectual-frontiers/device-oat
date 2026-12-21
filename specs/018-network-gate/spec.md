# 018 Network gate (owner, 2026-12-21)

"Without a proper network reaching the Internet the stick should pause and tell to test network until it's there."

- FR-001: the installer plans, erases and installs nothing until an address, a gateway, DNS, the Debian mirror and the mail service all answer.
- FR-002: while waiting, the screen shows each of those five checks as OK or MISSING, the elapsed seconds, and what to do; it re-tests every 3 seconds and continues by itself. Typing OFFLINE overrides the gate (no updates, mails wait in the outbox).
