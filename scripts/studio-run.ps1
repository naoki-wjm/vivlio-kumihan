# 画面の鯖（node src/cli.js --studio）を、ログをファイルに残しながら動かす。
# タスク スケジューラの「ログオンした時」から呼ぶ（scripts/studio-task.ps1 で登録）。手で呼んでもよい。
# 鯖へ渡す引数は -StudioArgs で（例: -StudioArgs '--port','13300'）。ログは out/studio.log（5MB を超えたら out/studio.log.old へ回す）
param([string[]]$StudioArgs = @())

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$outDir = Join-Path $root 'out'
New-Item -ItemType Directory -Force $outDir | Out-Null
$log = Join-Path $outDir 'studio.log'
if ((Test-Path $log) -and (Get-Item $log).Length -gt 5MB) { Move-Item -Force $log "$log.old" }

$node = (Get-Command node -ErrorAction Stop).Source
$stamp = { Get-Date -Format 'yyyy-MM-dd HH:mm:ss' }
Add-Content -Encoding utf8 $log ("==== " + (& $stamp) + " 立てます")
# 鯖の出力（UTF-8）を、字の形を変えずにそのままログへ足す（PowerShell 5.1 のリダイレクトは UTF-16 にしてしまうので cmd に任せる）。
# 鯖が止まるまでここで待つ
# 道筋は環境変数で cmd に渡す（PowerShell 5.1 は外の命令へ渡す引用符を崩すので、--% で字のまま渡し cmd に展開させる）
$env:KH_NODE = $node
$env:KH_CLI = Join-Path $root 'src\cli.js'
$env:KH_LOG = $log
# 空の環境変数は cmd が %KH_ARGS% の字のまま残すので、引数の無い時は別の行で
if ($StudioArgs.Count -gt 0) {
  $env:KH_ARGS = ($StudioArgs -join ' ')
  cmd.exe /d /s /c --% ""%KH_NODE%" "%KH_CLI%" --studio %KH_ARGS% >> "%KH_LOG%" 2>&1"
} else {
  cmd.exe /d /s /c --% ""%KH_NODE%" "%KH_CLI%" --studio >> "%KH_LOG%" 2>&1"
}
Add-Content -Encoding utf8 $log ("==== " + (& $stamp) + " 止まりました（" + $LASTEXITCODE + "）")
