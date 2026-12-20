# 006 Ready, then triage

Owner (2026-12-20): the stick experience was poor. After the install, send an email that the machine is ready to be triaged, shut down, and give complete instructions: how to turn it on and how to give an AI assistant a prompt to watch progress over SSH.

## Flow
1. Stick installs, reboots once into the installed disk (proves boot and network).
2. First boot of the installed system emails READY TO TRIAGE and powers off. No tests yet. Screen: remove the stick, then press power.
3. Next power-on: TRIAGE STARTED email (current address), tests, PROGRESS, verdict, power off.
4. A stick left in must not strand the user: the installer never erases a finished device-oat disk without typed ERASE and powers off instead.

## READY email (plain words, in order)
what happened; do this now; one paste-able block for an AI (machine name, serial, MAC, last IP, how to find it, exact ssh command, read-only commands, check interval, alert rules, finish rule); the same commands for a human; what each later email means. No passwords or keys.

## Watch account
`oatwatch`: key only, from `device-oat/watch.pub` on the stick (absent: no account, email says so), no sudo, sshd ForceCommand `oat-watch` allows only `device-oat status|logs|report|rules` and `uptime`. Human account `snshah` is unchanged.

## Acceptance
Unit test of the email text; wrapper rejects anything else; Hyper-V run following the README, including pasting the emailed prompt.
