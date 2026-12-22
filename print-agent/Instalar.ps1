# Execute em PowerShell como administrador no Windows que possui a impressora.
param([Parameter(Mandatory=$true)][string]$Server,
      [Parameter(Mandatory=$true)][string]$Code,
      [string]$Printer='SAMSUNGM4070',
      [string]$PrinterIp='192.168.25.204',
      [switch]$Simulate)
$ErrorActionPreference='Stop'
$principal=New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if(!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Execute como administrador.'}
$dir=Join-Path $env:ProgramData 'VGON-Print-Agent'
$taskName='VGON Print Agent'
$existingTask=Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if($existingTask){throw 'O agente já está instalado. Utilize Configurar-Impressora.ps1 para alterar a impressora sem novo pareamento.'}
New-Item -ItemType Directory -Force -Path $dir|Out-Null
# Restrinja a credencial do agente e as prévias a administradores e SYSTEM.
& icacls.exe $dir '/inheritance:r' '/grant:r' '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
if($LASTEXITCODE){throw 'Falha ao proteger a pasta do agente.'}
if($PrinterIp){
    $Printer=& (Join-Path $PSScriptRoot 'Configurar-Impressora.ps1') -Printer $Printer -PrinterIp $PrinterIp -QueueOnly
}
$scriptPath=Join-Path $dir 'VGON-Print-Agent.ps1'
$configPath=Join-Path $dir 'config.json'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'VGON-Print-Agent.ps1') -Destination $scriptPath
& $scriptPath -Mode Pair -Server $Server -Code $Code -Printer $Printer -Simulate:$Simulate -ConfigPath $configPath
$action=New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument ('-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "{0}" -Mode Run -ConfigPath "{1}"' -f $scriptPath,$configPath)
$trigger=New-ScheduledTaskTrigger -AtStartup
$settings=New-ScheduledTaskSettingsSet -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -User 'SYSTEM' -RunLevel Highest -Description 'VGON Print Agent: consulta HTTPS e impressão A4 de OS.'|Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Output "Agente instalado. Consulte $dir\agent.log e o painel de impressoras do ERP."
