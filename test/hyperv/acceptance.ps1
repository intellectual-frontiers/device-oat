<#
.SYNOPSIS
  Fast functional acceptance loop on Hyper-V: one golden VM, a checkpoint, and `device-oat acceptance-vm` per commit. No stick image rebuild.
.DESCRIPTION
  First run (or -Rebuild): install the golden VM from the stick image by following the README, power it off at READY TO TRIAGE, then run this script with -MakeGolden.
  Every later run: revert to the checkpoint, start the VM, copy the freshly built binary into it over SSH, run acceptance-vm, print the result, power off.
  Build the binary first on any Linux box:  bun run build   (produces dist/device-oat, a bun-linux-x64-baseline executable)
  Needs: elevated PowerShell, the Hyper-V module, ssh/scp (Windows OpenSSH), the private key whose public half is device-oat\watch.pub is NOT used here: this uses snshah.
  NOT yet exercised on a real Hyper-V host; treat it as a starting point and fix what it finds.
.EXAMPLE
  .\acceptance.ps1 -VmName oat-golden -Binary ..\..\dist\device-oat -MakeGolden
  .\acceptance.ps1 -VmName oat-golden -Binary ..\..\dist\device-oat
#>
param(
  [Parameter(Mandatory)][string]$VmName,
  [Parameter(Mandatory)][string]$Binary,
  [string]$Checkpoint = 'oat-golden',
  [string]$User = 'snshah',
  [switch]$MakeGolden,
  [int]$BootTimeoutSec = 240
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path $Binary)) { throw "binary not found: $Binary (build it with: bun run build)" }
function Get-VmIp { (Get-VMNetworkAdapter -VMName $VmName).IPAddresses | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' } | Select-Object -First 1 }
if ($MakeGolden) {
  if ((Get-VM $VmName).State -ne 'Off') { throw "power the VM off first (it should have switched itself off at READY TO TRIAGE)" }
  Get-VMSnapshot -VMName $VmName -Name $Checkpoint -ErrorAction SilentlyContinue | Remove-VMSnapshot
  Checkpoint-VM -Name $VmName -SnapshotName $Checkpoint
  Write-Host "[OK] checkpoint '$Checkpoint' taken for $VmName"; return
}
$t0 = Get-Date
Restore-VMSnapshot -VMName $VmName -Name $Checkpoint -Confirm:$false
Start-VM $VmName
$ip = $null; $deadline = (Get-Date).AddSeconds($BootTimeoutSec)
while (-not $ip -and (Get-Date) -lt $deadline) { Start-Sleep 3; $ip = Get-VmIp }
if (-not $ip) { throw "no IP address within $BootTimeoutSec s: check the VM's network switch" }
$opts = @('-o','StrictHostKeyChecking=no','-o','UserKnownHostsFile=NUL','-o','ConnectTimeout=5')
while ((Get-Date) -lt $deadline) { & ssh @opts "$User@$ip" true 2>$null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep 3 }
& scp @opts $Binary "$User@${ip}:/tmp/device-oat.new"
if ($LASTEXITCODE -ne 0) { throw 'scp failed' }
# replace the installed binary, run the fast acceptance as root, keep the exit code
& ssh @opts "$User@$ip" 'sudo install -m 0755 /tmp/device-oat.new /opt/device-oat/bin/device-oat && sudo device-oat acceptance-vm'
$code = $LASTEXITCODE
Write-Host ("[{0}] acceptance-vm exit {1} in {2:n0} s" -f $(if ($code -eq 0) {'PASS'} else {'FAIL'}), $code, ((Get-Date) - $t0).TotalSeconds)
Stop-VM $VmName -TurnOff -Force
exit $code
