<#
.SYNOPSIS
  Write device-oat.img to a USB stick on Windows 10/11 (run elevated), and optionally add your mail.conf.
.DESCRIPTION
  Plan first, write only with -Apply. Refuses anything that is not a USB disk, is a boot/system disk, or is larger than
  256 GB. The ISO is a hybrid image: it is written raw (no format step needed) and boots on UEFI and legacy BIOS machines.
  After the write, the free space on the stick becomes a FAT32 volume labelled OAT, where reports are saved.
  -ReleaseDir copies a folder holding a signed release (manifest.json, manifest.json.sig, the binary) to device-oat\release and points the machine at it (file:///var/device-oat/release): offline updates and tests, no network needed.
  -UpdateUrl writes device-oat\update.url, the https:// (or file://) place releases are fetched from instead of the default GitHub Release.
  -OpsKey copies a PUBLIC ssh key to device-oat\ops.pub: it becomes 's-device-ops', the key-only operations account that may run a fixed list of root commands (software updates, apt upgrade, soak, restart of the collector).
  -Adopt manual|auto writes device-oat\adopt: this machine is adopted at install (it pulls releases from the public project; auto applies them after a 24 h delay, manual waits for the ops account). Without it the machine never updates itself, it only mails when a release is available.
  -WatchKey copies a PUBLIC ssh key to device-oat\watch.pub: it becomes the key-only, read-only 's-device-oat' account an AI assistant uses to watch the tests.
  -MailConf copies your filled-in mail.conf there (SMTP settings never go into the image).
.EXAMPLE
  .\write-stick.ps1 -Image .\device-oat.img                              # lists USB disks, changes nothing
  .\write-stick.ps1 -Image .\device-oat.img -DiskNumber 3 -Apply -MailConf .\mail.conf
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Image,
  [int]$DiskNumber = -1,
  [switch]$Apply,
  [string]$MailConf,
  [string]$WatchKey,
  [string]$Adopt,
  [string]$OpsKey,
  [string]$ReleaseDir,
  [string]$UpdateUrl
)
$ErrorActionPreference = 'Stop'
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this in an elevated (Administrator) PowerShell.' }
$Iso = (Resolve-Path $Image).Path
$isoLen = (Get-Item $Iso).Length
$sumFile = "$Iso.sha256"
$want = if (Test-Path $sumFile) { ((Get-Content $sumFile -TotalCount 1) -split '\s+')[0].ToUpper() } else { $null }
$have = (Get-FileHash $Iso -Algorithm SHA256).Hash
if ($want -and $want -ne $have) { throw "Image does not match $sumFile (got $have)" }
Write-Host ("Image {0}  {1:N0} MB  SHA-256 {2}{3}" -f $Iso, ($isoLen / 1MB), $have.Substring(0, 16), $(if ($want) { ' (matches .sha256)' } else { ' (no .sha256 file to compare)' }))

$usb = Get-Disk | Where-Object { $_.BusType -eq 'USB' }
if ($DiskNumber -lt 0) {
  Write-Host 'USB disks:'; $usb | ForEach-Object { Write-Host ("  disk {0}: {1}  {2:N1} GB" -f $_.Number, $_.FriendlyName, ($_.Size / 1GB)) }
  Write-Host 'Re-run with -DiskNumber N (and -Apply to write).'; exit 0
}
$disk = Get-Disk -Number $DiskNumber
if ($disk.BusType -ne 'USB') { throw "disk $DiskNumber is $($disk.BusType), not USB: refusing" }
if ($disk.IsBoot -or $disk.IsSystem) { throw "disk $DiskNumber is a boot/system disk: refusing" }
if ($disk.Size -gt 256GB) { throw "disk $DiskNumber is $([math]::Round($disk.Size/1GB)) GB: refusing (not a stick)" }
if ($disk.Size -lt $isoLen) { throw "disk $DiskNumber is too small for the image (use a 4 GB or larger stick)" }
Write-Host ("Target: disk {0} '{1}' {2:N1} GB (USB). ALL DATA ON IT WILL BE ERASED." -f $DiskNumber, $disk.FriendlyName, ($disk.Size / 1GB))
if (-not $Apply) { Write-Host 'PLAN ONLY. Re-run with -Apply to write.'; exit 2 }

Clear-Disk -Number $DiskNumber -RemoveData -RemoveOEM -Confirm:$false
Set-Disk -Number $DiskNumber -IsOffline $true -ErrorAction SilentlyContinue
$path = "\\.\PhysicalDrive$DiskNumber"
$fs = [IO.FileStream]::new($path, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::ReadWrite, 4MB, [IO.FileOptions]::WriteThrough)
try {
  # Write everything after the first 4 MB first, and the first 4 MB (partition table) LAST: with the partition table
  # in place early, Windows mounts the new volume mid-write and refuses further writes ("Access ... is denied").
  $in = [IO.File]::OpenRead($Iso); $buf = New-Object byte[] (4MB); $done = 0L
  $head = [math]::Min(4MB, $isoLen)
  foreach ($seg in @(@($head, $isoLen), @(0L, $head))) {
    $from = [long]$seg[0]; $to = [long]$seg[1]; $in.Position = $from; $fs.Position = $from; $pos = $from
    while ($pos -lt $to) {
      $n = $in.Read($buf, 0, [int][math]::Min($buf.Length, $to - $pos)); if ($n -le 0) { break }
      $w = [int]([math]::Ceiling($n / 512.0) * 512); if ($w -gt $n) { [Array]::Clear($buf, $n, $w - $n) }
      $fs.Write($buf, 0, $w); $pos += $n; $done += $n
      Write-Progress -Activity 'Writing device-oat.img' -Status ("{0:N0} / {1:N0} MB" -f ($done / 1MB), ($isoLen / 1MB)) -PercentComplete ([int](100 * $done / $isoLen))
    }
  }
  $fs.Flush(); $in.Close()
  # read back and compare
  $fs.Position = 0; $sha = [Security.Cryptography.SHA256]::Create(); $left = $isoLen
  while ($left -gt 0) { $r = $fs.Read($buf, 0, [int][math]::Min($buf.Length, [math]::Ceiling($left / 512.0) * 512)); if ($r -le 0) { break }; $use = [int][math]::Min($r, $left); [void]$sha.TransformBlock($buf, 0, $use, $null, 0); $left -= $use }
  [void]$sha.TransformFinalBlock($buf, 0, 0)
  $back = ([BitConverter]::ToString($sha.Hash) -replace '-', '')
} finally { $fs.Dispose() }
if ($back -ne $have) { throw "read-back check FAILED (stick returned $back): try another stick or port" }
Write-Host '[OK] written and read back correctly.'
Set-Disk -Number $DiskNumber -IsOffline $false -ErrorAction SilentlyContinue
Update-Disk -Number $DiskNumber -ErrorAction SilentlyContinue

# The stick is now one FAT32 volume with a \device-oat folder; copy settings into it
Start-Sleep -Seconds 3
# Windows often leaves the new volume without a drive letter: assign one.
foreach ($pt in (Get-Partition -DiskNumber $DiskNumber -ErrorAction SilentlyContinue)) {
  if (-not $pt.DriveLetter -and $pt.Type -ne 'Reserved' -and $pt.Size -gt 100MB) {
    try { Add-PartitionAccessPath -DiskNumber $DiskNumber -PartitionNumber $pt.PartitionNumber -AssignDriveLetter -ErrorAction Stop } catch {}
  }
}
Start-Sleep -Seconds 2
$vol = Get-Partition -DiskNumber $DiskNumber -ErrorAction SilentlyContinue | Get-Volume -ErrorAction SilentlyContinue | Where-Object { $_.FileSystemLabel -eq 'OAT' } | Select-Object -First 1
if ($vol -and $vol.DriveLetter) {
  $dest = "$($vol.DriveLetter):\device-oat"
  if ($MailConf) { [IO.File]::WriteAllText("$dest\mail.conf", ((Get-Content -Raw $MailConf) -replace "`r`n","`n"), (New-Object Text.UTF8Encoding $false)); Write-Host "[OK] mail.conf copied to $dest (Unix line endings)" }
  if ($WatchKey) { [IO.File]::WriteAllText("$dest\watch.pub", ((Get-Content -Raw $WatchKey) -replace "`r`n","`n"), (New-Object Text.UTF8Encoding $false)); Write-Host "[OK] watch.pub (public key for the AI watch account) copied to $dest" }
  if ($Adopt) { if ($Adopt -notin @("manual","auto")) { throw "-Adopt must be manual or auto" }; [IO.File]::WriteAllText("$dest\adopt", "$Adopt`n", (New-Object Text.UTF8Encoding $false)); Write-Host "[OK] adopt = $Adopt" }
  if ($OpsKey) { [IO.File]::WriteAllText("$dest\ops.pub", ((Get-Content -Raw $OpsKey) -replace "`r`n","`n"), (New-Object Text.UTF8Encoding $false)); Write-Host "[OK] ops.pub (operations account s-device-ops)" }
  if ($ReleaseDir) { Copy-Item -Recurse -Force (Join-Path $ReleaseDir '*') (New-Item -ItemType Directory -Force "$dest\release").FullName; [IO.File]::WriteAllText("$dest\update.url", "file:///var/device-oat/release`n", (New-Object Text.UTF8Encoding $false)); Write-Host "[OK] release folder copied (offline updates)" }
  elseif ($UpdateUrl) { [IO.File]::WriteAllText("$dest\update.url", "$UpdateUrl`n", (New-Object Text.UTF8Encoding $false)); Write-Host "[OK] update.url" }
  Write-Host "[OK] settings and reports live in $dest (mail.conf.example is there too)"
} else {
  Write-Warning 'Windows did not mount the stick; unplug and replug it, then copy mail.conf into the \device-oat folder by hand.'
  if ($MailConf) { Write-Error 'mail.conf was NOT copied to the stick.' }
}
Write-Host 'Done. Boot a machine from the stick (UEFI boot menu, usually F10/F12/Esc at power-on).'
