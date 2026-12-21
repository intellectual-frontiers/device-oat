<#
.SYNOPSIS
  Fast functional acceptance loop on Hyper-V: one golden VM, a checkpoint, and `device-oat acceptance-vm` per commit. No stick image rebuild.
.DESCRIPTION
  Prepare the golden VM once (or after a stick image change):
    1. Install it from the stick image by following the README; it shows MINIMAL SYSTEM INSTALLED, press any key to shut down. Remove the stick drive.
    2. Power it on, log in as snshah (change the first password), add your public key to ~/.ssh/authorized_keys.
    3. sudo systemctl disable --now device-oat-firstboot   (otherwise every boot of the checkpoint starts the hour-long tests)
    4. sudo poweroff, then run this script with -MakeGolden.
  Every later run: revert to the checkpoint, start the VM, copy the freshly built binary into it over SSH, run acceptance-vm, print the result, power off.
  Set $env:OAT_SUDO_PASSWORD to the password you chose in step 2 (it is sent to sudo over SSH, never stored or printed).
  Build the binary first on any Linux box:  bun run build   (produces dist/device-oat, a bun-linux-x64-baseline executable)
  Needs: elevated PowerShell, the Hyper-V module, ssh/scp (Windows OpenSSH).
.EXAMPLE
  .\acceptance.ps1 -VmName oat-golden -MakeGolden
  .\acceptance.ps1 -VmName oat-golden -Binary ..\..\dist\device-oat -KeyFile ~\.ssh\oat-golden
#>
param(
  [Parameter(Mandatory)][string]$VmName,
  [string]$Binary,
  [string]$KeyFile,
  [string]$Checkpoint = 'oat-golden',
  [string]$User = 'snshah',
  [switch]$MakeGolden,
  [int]$BootTimeoutSec = 240
)
$ErrorActionPreference = 'Stop'
if ($MakeGolden) {
  if ((Get-VM $VmName).State -ne 'Off') { throw "power the VM off first" }
  Get-VMSnapshot -VMName $VmName -Name $Checkpoint -ErrorAction SilentlyContinue | Remove-VMSnapshot
  Checkpoint-VM -Name $VmName -SnapshotName $Checkpoint
  Write-Host "[OK] checkpoint '$Checkpoint' taken for $VmName"; return
}
if (-not $Binary -or -not (Test-Path $Binary)) { throw "binary not found: $Binary (build it with: bun run build)" }
if (-not $env:OAT_SUDO_PASSWORD) { throw 'set $env:OAT_SUDO_PASSWORD to the golden VM password' }
# Hyper-V reports no guest addresses for this image, so fall back to the host's neighbour table by MAC.
function Get-VmIp {
  $a = Get-VMNetworkAdapter -VMName $VmName
  $ip = $a.IPAddresses | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' } | Select-Object -First 1
  if ($ip) { return $ip }
  $mac = $a.MacAddress -replace '(..)(?!$)', '$1-'
  (Get-NetNeighbor -AddressFamily IPv4 | Where-Object { $_.LinkLayerAddress -eq $mac -and $_.State -ne 'Unreachable' } | Select-Object -First 1).IPAddress
}
$opts = @('-o','StrictHostKeyChecking=no','-o','UserKnownHostsFile=NUL','-o','LogLevel=ERROR','-o','ConnectTimeout=5','-o','BatchMode=yes')
if ($KeyFile) { $opts += @('-i', $KeyFile, '-o', 'IdentitiesOnly=yes') }
$t0 = Get-Date
Restore-VMSnapshot -VMName $VmName -Name $Checkpoint -Confirm:$false
Start-VM $VmName
try {
  $ready = $false; $deadline = (Get-Date).AddSeconds($BootTimeoutSec)
  while (-not $ready -and (Get-Date) -lt $deadline) {
    Start-Sleep 3
    $ip = Get-VmIp
    if ($ip) { & ssh @opts "$User@$ip" true 2>$null; $ready = ($LASTEXITCODE -eq 0) }
  }
  if (-not $ready) { throw "no SSH login within $BootTimeoutSec s (address '$ip'): check the network switch and that the key is in the checkpoint" }
  & scp @opts $Binary "$User@${ip}:/tmp/device-oat.new"
  if ($LASTEXITCODE -ne 0) { throw 'scp failed' }
  # replace the installed binary, run the fast acceptance as root, keep the exit code
  $env:OAT_SUDO_PASSWORD | & ssh @opts "$User@$ip" 'IFS= read -r P; P=${P%$(printf "\r")}; printf "%s\n" "$P" | sudo -S -p "" sh -c "install -m 0755 /tmp/device-oat.new /opt/device-oat/bin/device-oat && device-oat acceptance-vm"'
  $code = $LASTEXITCODE
  Write-Host ("[{0}] acceptance-vm exit {1} in {2:n0} s" -f $(if ($code -eq 0) {'PASS'} else {'FAIL'}), $code, ((Get-Date) - $t0).TotalSeconds)
} finally {
  Stop-VM $VmName -TurnOff -Force
}
exit $code
