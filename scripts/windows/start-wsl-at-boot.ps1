# Starts WSL when Windows boots (before anyone signs in) and keeps it running,
# so systemd brings up Docker, the VoxMIDI containers, the Cloudflare tunnel
# and the GPU services. Run once in an admin PowerShell:
#   powershell -ExecutionPolicy Bypass -File scripts\windows\start-wsl-at-boot.ps1
# Remove it later with: Unregister-ScheduledTask -TaskName "VoxMIDI WSL" -Confirm:$false
# Some WSL versions won't start before anyone signs in. If voxmidi.com stays
# down after a reboot until you sign in, run this again with -AtLogon (and turn
# on automatic sign-in for this PC if you want it fully hands-off).
param([string]$Distro = "", [switch]$AtLogon)

if (-not $Distro) {
  $Distro = (wsl.exe -l -q | Where-Object { $_.Trim() } | Select-Object -First 1).Trim() -replace "`0", ""
}
Write-Host "Starting WSL distro '$Distro' at boot"

$action = New-ScheduledTaskAction -Execute "wsl.exe" -Argument "-d $Distro --exec /bin/sh -c `"exec sleep infinity`""
if ($AtLogon) {
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $logon = "Interactive"
} else {
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $logon = "S4U"
}
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType $logon -RunLevel Highest
Register-ScheduledTask -TaskName "VoxMIDI WSL" -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Write-Host "Done. After the next reboot, check from your phone that voxmidi.com loads before you sign in to Windows."
