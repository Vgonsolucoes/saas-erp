param(
    [string]$Printer='SAMSUNGM4070',
    [string]$PrinterIp='192.168.25.204',
    [Nullable[bool]]$Simulation,
    [switch]$QueueOnly
)
$ErrorActionPreference='Stop'
$configPath=Join-Path $env:ProgramData 'VGON-Print-Agent\config.json'
if(!$QueueOnly -and !(Test-Path -LiteralPath $configPath)){throw 'Agente ainda não instalado. Use o instalador.'}
if(!$PrinterIp){throw 'Informe o endereço IPv4 da impressora.'}
$address=$null
if(![Net.IPAddress]::TryParse($PrinterIp,[ref]$address) -or $address.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork){throw 'Endereço IPv4 inválido.'}
$selected=Get-Printer -Name $Printer -ErrorAction SilentlyContinue
if(!$selected){throw "A impressora $Printer não está instalada. Instale o driver Samsung M4070FR no Windows."}
$ports=@(Get-PrinterPort | Where-Object {$_.PrinterHostAddress -eq $PrinterIp})
$existing=@(Get-Printer | Where-Object {$_.PortName -in $ports.Name -and $_.DriverName -eq $selected.DriverName}) | Select-Object -First 1
if($existing){
  $queue=$existing.Name
}else{
  $portName="VGON_IP_$PrinterIp"
  $port=Get-PrinterPort -Name $portName -ErrorAction SilentlyContinue
  if($port -and $port.PrinterHostAddress -ne $PrinterIp){throw 'A porta VGON existente possui endereço diferente.'}
  if(!$port){Add-PrinterPort -Name $portName -PrinterHostAddress $PrinterIp -PortNumber 9100}
  $queue="VGON M4070 - $PrinterIp"
  $installed=Get-Printer -Name $queue -ErrorAction SilentlyContinue
  if($installed -and ($installed.PortName -ne $portName -or $installed.DriverName -ne $selected.DriverName)){throw 'Já existe uma fila VGON com configuração diferente.'}
  if(!$installed){Add-Printer -Name $queue -DriverName $selected.DriverName -PortName $portName}
}
if($QueueOnly){return $queue}
$config=Get-Content -LiteralPath $configPath -Raw|ConvertFrom-Json
$config.printer=$queue
if($PSBoundParameters.ContainsKey('Simulation')){$config.simulation=[bool]$Simulation}

$config|ConvertTo-Json|Set-Content -LiteralPath $configPath -Encoding UTF8
if(Get-ScheduledTask -TaskName 'VGON Print Agent' -ErrorAction SilentlyContinue){
    Stop-ScheduledTask -TaskName 'VGON Print Agent'
    Start-ScheduledTask -TaskName 'VGON Print Agent'
}
Write-Output "Impressora configurada: $queue"
