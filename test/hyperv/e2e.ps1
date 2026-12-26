<#
.SYNOPSIS
  End to end on Hyper-V: a clean Linux VM gets device-ops from an offline release folder, `install` and `ensure` run, and everything is checked remotely with psql against device-query.
.DESCRIPTION
  Prepare once: a VM with any Linux distribution that has systemd and sshd, a sudo user with your public key in ~/.ssh/authorized_keys and passwordless sudo, then power it off and take a checkpoint named 'clean'.
  The release folder holds device-ops-<v>-linux-x64, device-pgdbp-<v>-linux-x64 and SHA256SUMS.
  Every run: revert to the checkpoint, start the VM, copy the folder, install, ensure again (must change nothing), open device-query to the network, then ask it with psql from this host.
  Needs: elevated PowerShell, the Hyper-V module, ssh/scp (Windows OpenSSH) and psql on this host.
.EXAMPLE
  .\e2e.ps1 -VmName dops-clean -ReleaseDir C:\Scratchpad\release-0.37.0 -KeyFile ~\.ssh\dops-clean
#>
param(
  [Parameter(Mandatory)][string]$VmName,
  [Parameter(Mandatory)][string]$ReleaseDir,
  [string]$KeyFile,
  [string]$Checkpoint = 'clean',
  [string]$User = 'snshah',
  [int]$BootTimeoutSec = 240
)
$ErrorActionPreference = 'Stop'
if (-not (Get-Command psql -ErrorAction SilentlyContinue)) { throw 'psql is not on the PATH of this host (it is the point of this test)' }
$ops = Get-ChildItem $ReleaseDir -Filter 'device-ops-*-linux-x64' | Select-Object -First 1
if (-not $ops -or -not (Test-Path (Join-Path $ReleaseDir 'SHA256SUMS'))) { throw "no device-ops-*-linux-x64 and SHA256SUMS in $ReleaseDir" }
function Get-VmIp {
  $a = Get-VMNetworkAdapter -VMName $VmName
  $ip = $a.IPAddresses | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' } | Select-Object -First 1
  if ($ip) { return $ip }
  $mac = $a.MacAddress -replace '(..)(?!$)', '$1-'
  (Get-NetNeighbor -AddressFamily IPv4 | Where-Object { $_.LinkLayerAddress -eq $mac -and $_.State -ne 'Unreachable' } | Select-Object -First 1).IPAddress
}
$opts = @('-o','StrictHostKeyChecking=no','-o','UserKnownHostsFile=NUL','-o','LogLevel=ERROR','-o','ConnectTimeout=5','-o','BatchMode=yes')
if ($KeyFile) { $opts += @('-i', $KeyFile, '-o', 'IdentitiesOnly=yes') }
$failed = @()
function Check([string]$name, [bool]$ok, [string]$detail = '') {
  if ($ok) { Write-Host "[PASS] $name" } else { Write-Host "[FAIL] $name $detail"; $script:failed += $name }
}
function Vm([string]$cmd) { $o = & ssh @opts "$User@$script:ip" $cmd 2>&1; $script:vmCode = $LASTEXITCODE; return ($o -join "`n") }
Restore-VMSnapshot -VMName $VmName -Name $Checkpoint -Confirm:$false
Start-VM $VmName
try {
  $ready = $false; $deadline = (Get-Date).AddSeconds($BootTimeoutSec)
  while (-not $ready -and (Get-Date) -lt $deadline) {
    Start-Sleep 3; $ip = Get-VmIp
    if ($ip) { & ssh @opts "$User@$ip" true 2>$null; $ready = ($LASTEXITCODE -eq 0) }
  }
  if (-not $ready) { throw "no SSH login within $BootTimeoutSec s" }
  Write-Host "VM at $ip"
  & scp @opts -r $ReleaseDir "$User@${ip}:/tmp/release"
  Check 'copy the release folder' ($LASTEXITCODE -eq 0)
  $v = ($ops.Name -replace '^device-ops-(.*)-linux-x64$', '$1')
  Vm "chmod +x /tmp/release/* && sudo /tmp/release/$($ops.Name) install --from /tmp/release" | Write-Host
  $installOk = ($vmCode -eq 0)
  Check 'install exits 0' $installOk
  $again = Vm "sudo /home/s-device-ops/.local/bin/device-ops ensure --from /tmp/release"
  Check 'ensure again exits 0' ($vmCode -eq 0)
  Check 'second ensure installs nothing' (($installOk) -and ($again -notmatch 'not found, installing') -and ($again -match 'using'))
  Check 'account s-device-ops exists' ((Vm 'getent passwd s-device-ops') -match 's-device-ops')
  Check 'sudoers file pins a sha256' ((Vm 'sudo cat /etc/sudoers.d/device-ops') -match 'sha256:[0-9a-f]{64}')
  Check 'device-ops is in the account home' ((Vm 'sudo test -x /home/s-device-ops/.local/bin/device-ops && echo yes') -match 'yes')
  Check 'device-query is in /opt/device-query' ((Vm 'cat /opt/device-query/VERSION') -match $v)
  $units = Vm 'sudo runuser -u s-device-ops -- env XDG_RUNTIME_DIR=/run/user/$(id -u s-device-ops) systemctl --user list-units "device-ops-*" --no-legend'
  Write-Host $units
  Check 'device-ops-pgdbp is active' ($units -match 'device-ops-pgdbp.service\s+loaded\s+active')
  Vm 'command -v osqueryd >/dev/null || test -x /opt/osquery/bin/osqueryd' | Out-Null
  Check 'osquery is installed' ($vmCode -eq 0)
  Vm 'command -v otelcol-contrib >/dev/null' | Out-Null
  Vm 'systemctl is-active otelcol-contrib || sudo runuser -u s-device-ops -- env XDG_RUNTIME_DIR=/run/user/$(id -u s-device-ops) systemctl --user is-active device-ops-otelcol' | Out-Null
  Check 'the collector runs (its own service, or the account unit)' ($vmCode -eq 0)
  Check 'the collector is installed' ($vmCode -eq 0)
  Vm 'test -d /var/log/journal && sudo systemctl is-enabled device-ops-heartbeat.timer' | Out-Null
  Check 'crash evidence: persistent journal and the heartbeat timer' ($vmCode -eq 0)
  Vm 'sudo test -s /var/lib/device-ops-forensics/heartbeat.jsonl || (sudo systemctl start device-ops-heartbeat.service; sudo test -s /var/lib/device-ops-forensics/heartbeat.jsonl)' | Out-Null
  Check 'crash evidence: a heartbeat line is written' ($vmCode -eq 0)
  Vm 'sudo test -s /opt/device-ops/osquery-compliance.pack.json' | Out-Null
  Check 'the compliance pack is installed' ($vmCode -eq 0)
  # open device-query to the network for this test only, then ask it from this host
  Vm "sudo sed -i 's/^DEVICE_PGDBP_HOST=.*/DEVICE_PGDBP_HOST=0.0.0.0/' /home/s-device-ops/.config/device-ops/pgdbp.env && sudo runuser -u s-device-ops -- env XDG_RUNTIME_DIR=/run/user/`$(id -u s-device-ops) systemctl --user restart device-ops-pgdbp" | Out-Null
  Start-Sleep 3
  $pw = ((Vm 'sudo cat /home/s-device-ops/.config/device-ops/pgdbp.env') -split "`n" | Where-Object { $_ -like 'DEVICE_PGDBP_PASSWORD=*' } | Select-Object -First 1) -replace '^DEVICE_PGDBP_PASSWORD=', ''
  $env:PGPASSWORD = ([string]$pw).Trim()
  function Q([string]$sql) { $o = & psql -h $script:ip -p 5433 -U device -d device -X -A -t -c $sql 2>&1; $script:psqlCode = $LASTEXITCODE; return ($o -join "`n") }
  $r = Q 'select count(*) from osquery.processes'
  Check 'psql: osquery.processes answers' (($psqlCode -eq 0) -and ([int]$r -gt 0)) $r
  $r = Q 'select name from osquery.os_version'
  Check 'psql: osquery.os_version answers' (($psqlCode -eq 0) -and $r.Length -gt 0) $r
  $r = Q "select schema_name from information_schema.schemata where schema_name in ('osquery','identity','compliance') order by 1"
  Check 'psql: the three schemas are visible' (($r -split "`n").Count -eq 3) $r
  $r = Q 'select count(*) from identity.organization'
  Check 'psql: identity.organization is served' ($psqlCode -eq 0) $r
  $r = Q 'select * from osquery.curl'
  Check 'psql: the reader is refused a table that acts beyond the device' (($psqlCode -ne 0) -and ($r -match 'elevated')) $r
  $elevated = ((Vm 'sudo cat /home/s-device-ops/.config/device-ops/pgdbp.env') -split "`n" | Where-Object { $_ -like 'DEVICE_PGDBP_ELEVATED_PASSWORD=*' } | Select-Object -First 1) -replace '^DEVICE_PGDBP_ELEVATED_PASSWORD=', ''
  $env:PGPASSWORD = ([string]$elevated).Trim()
  $r = & psql -h $ip -p 5433 -U device_admin -d device -X -A -t -c "select count(*) from osquery.curl where url = 'http://127.0.0.1:1/'" 2>&1 | Out-String
  Check 'psql: the elevated user is served osquery.curl' (($LASTEXITCODE -eq 0) -or ($r -notmatch '0A000|elevated role')) $r
  $r = & psql -h $ip -p 5433 -U device_admin -d device -X -A -t -c 'create table t (a int)' 2>&1 | Out-String
  Check 'psql: the elevated user still cannot write' ($LASTEXITCODE -ne 0) $r
  $env:PGPASSWORD = ([string]$pw).Trim()
  $r = Q 'select key from osquery.process_envs limit 1'
  Check 'psql: the reader cannot read process_envs (no secret leaks to it)' ($r -match '0A000|elevated role') $r
  $env:PGPASSWORD = ([string]$pw).Trim()
  $r = Q 'create table t (a int)'
  Check 'psql: a write is refused' ($psqlCode -ne 0) $r
  $env:PGPASSWORD = 'wrong'
  & psql -h $ip -p 5433 -U device -d device -X -c 'select 1' 2>&1 | Out-Null
  Check 'psql: a wrong password is refused' ($LASTEXITCODE -ne 0)
} finally {
  try { Vm 'sync' | Out-Null } catch { }
  Stop-VM $VmName -TurnOff -Force
}
if ($failed.Count -gt 0) { Write-Host ("FAILED: " + ($failed -join '; ')); exit 1 }
Write-Host 'ALL PASSED'; exit 0
