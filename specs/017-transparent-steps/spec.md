# 017 Transparent steps (owner, 2026-12-21)

"Every step that takes more than 15 seconds must be shown on screen, so I never sit and wonder."

- FR-001: every installer step that can take longer than 15 seconds runs through `long`, which shows what it is doing, the elapsed seconds, progress where measurable, what is normal, and what to do if nothing changes, refreshed every 3 seconds.
- FR-002: the first start and the test phases show a progress line at least every 15 seconds while a step runs.
- FR-003: a check fails when the installer calls a known long-running command (`unsquashfs`, `mkfs.ext4`, `grub-install`, `update-grub`, `apt-get`, `dd`) outside `long`.
