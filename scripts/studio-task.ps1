# 画面の鯖を常駐させる：タスク スケジューラに「ログオンした時に scripts/studio-run.ps1 を動かす」タスクを登録・立て直し・外す。
# 今のユーザーの権限だけで動く（管理者は要らない）。
#   登録:     powershell -NoProfile -File scripts\studio-task.ps1 install
#   立て直し: powershell -NoProfile -File scripts\studio-task.ps1 restart   （src/ を直した後）
#   様子:     powershell -NoProfile -File scripts\studio-task.ps1 status
#   外す:     powershell -NoProfile -File scripts\studio-task.ps1 uninstall
param([Parameter(Mandatory = $true)][ValidateSet('install', 'restart', 'status', 'uninstall')][string]$Action,
      [int]$Port = 13300)

$ErrorActionPreference = 'Stop'
$name = 'vivlio-kumihan studio'
$run = Join-Path $PSScriptRoot 'studio-run.ps1'

function Find-Studio {
  Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
    Where-Object { (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName -eq 'node' }
}

function Stop-Studio {
  # 127.0.0.1 の口で待っている鯖（node）だけを止める。タスクを止めても子の node が残る事があるので、口から探す。
  # 同じ番号の口を Tailscale（tailscaled）も tailnet の側で持っているので、node 以外には触らない
  try { Stop-ScheduledTask -TaskName $name -ErrorAction Stop } catch {}
  foreach ($x in @(Find-Studio)) { Stop-Process -Id $x.OwningProcess -Force -Confirm:$false -ErrorAction SilentlyContinue }
}

switch ($Action) {
  'install' {
    $ps = (Get-Command powershell.exe).Source
    $taskAction = New-ScheduledTaskAction -Execute $ps -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $run + '"')
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) `
      -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
    $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $name -Action $taskAction -Trigger $trigger -Settings $settings -Principal $principal `
      -Description 'ビブリオ組版の画面の鯖（127.0.0.1 だけで待つ）' -Force | Out-Null
    Stop-Studio
    Start-ScheduledTask -TaskName $name
    "登録して立てました: $name"
  }
  'restart' {
    Stop-Studio
    Start-Sleep -Seconds 1
    Start-ScheduledTask -TaskName $name
    "立て直しました: $name"
  }
  'status' {
    $t = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    if (-not $t) { "登録されていません"; break }
    $listen = Find-Studio
    "タスク: $($t.State) ／ 口 ${Port}: $(if ($listen) { '待っています（pid ' + @($listen)[0].OwningProcess + '）' } else { '待っていません' })"
  }
  'uninstall' {
    Stop-Studio
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    "外しました: $name"
  }
}
