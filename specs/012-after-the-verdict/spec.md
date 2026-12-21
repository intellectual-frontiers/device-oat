# 012 After the verdict

Owner, 2026-12-21: once a test has finished with a good result, the machine should start like a normal machine, not like device-oat. device-oat exists to answer "put it into use" or "retire / wipe it".

## Rules
- R1. After a REUSE verdict (REUSE, REUSE WITH CAUTION, REUSE NEW DISK) the machine is **released**: `/var/device-oat/released` is written and the console dashboard (`device-oat-top.service`, `ConditionPathExists=!/var/device-oat/released`) no longer starts. The console shows a normal login prompt with a banner (`/etc/issue.d/20-device-oat.issue`): the verdict, `device-oat report`, `sudo device-oat retest`.
- R2. SSH, the s-device-oat watch login and the weekly check stay. Nothing re-tests and nothing powers the machine off at boot.
- R3. After a RETIRE or unstable verdict the dashboard stays and shows the verdict in red; the machine stays on. A wipe is a separate stick entry (spec 010).
- R4. `q` on the console dashboard of a finished machine stops the dashboard and starts a login prompt on tty1. During a test it does nothing (a test is never stopped from the console).
- R5. `device-oat release` releases a machine by hand (also for machines finished before this rule: the finished-boot path releases them automatically). `device-oat retest` forgets the verdict and markers; the next start runs the whole acceptance again.
- R6. The verdict mail still goes out first and the machine still powers off after it (power off means finished); only later starts are normal.
