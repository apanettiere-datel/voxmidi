# Keeps the home PC from sleeping or hibernating while it's plugged in, so
# voxmidi.com stays up. The screen can still turn off; that doesn't matter.
# Run in PowerShell. With no switch it only shows the current settings:
#     powershell -ExecutionPolicy Bypass -File scripts\windows\keep-awake.ps1
#     powershell -ExecutionPolicy Bypass -File scripts\windows\keep-awake.ps1 -Apply
param([switch]$Apply)

function Show-Sleep {
  $sub = 'SUB_SLEEP'
  foreach ($pair in @(@('STANDBYIDLE', 'Sleep after'), @('HIBERNATEIDLE', 'Hibernate after'))) {
    $out = powercfg /query SCHEME_CURRENT $sub $pair[0] | Select-String 'Current AC Power Setting Index'
    if ($out) {
      $secs = [Convert]::ToInt32(($out -split ':')[-1].Trim(), 16)
      $text = if ($secs -eq 0) { 'never' } else { "$([math]::Round($secs / 60)) minutes" }
      Write-Host "  $($pair[1]) (plugged in): $text"
    }
  }
}

Write-Host 'Current power settings:'
Show-Sleep

if ($Apply) {
  powercfg /change standby-timeout-ac 0
  powercfg /change hibernate-timeout-ac 0
  Write-Host 'Changed: the PC no longer sleeps or hibernates while plugged in.'
  Show-Sleep
} else {
  Write-Host 'Nothing changed. Run again with -Apply to turn sleep and hibernate off while plugged in.'
}
Write-Host 'Also worth a look: Settings > Windows Update > Advanced options > Active hours, so updates restart the PC at a quiet time.'
