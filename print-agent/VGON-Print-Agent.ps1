param(
    [ValidateSet('Pair','Run','ListPrinters','Test')] [string]$Mode = 'Run',
    [string]$Server = 'http://127.0.0.1:5001',
    [string]$Code,
    [string]$Printer = 'SAMSUNGM4070',
    [switch]$Simulate,
    [string]$ConfigPath = "$env:LOCALAPPDATA\VGON-Print-Agent\config.json"
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$folder = Split-Path -Parent $ConfigPath
New-Item -ItemType Directory -Force -Path $folder | Out-Null

function Write-AgentLog([string]$Message) {
    Add-Content -LiteralPath (Join-Path $folder 'agent.log') -Value "$(Get-Date -Format s) $Message" -Encoding UTF8
}
function Draw-Label($Graphics, $Payload) {
    $Graphics.PageUnit = [System.Drawing.GraphicsUnit]::Display
    $Graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $black = [System.Drawing.Brushes]::Black
    $gray = [System.Drawing.Brushes]::DimGray
    $title = New-Object System.Drawing.Font('Arial', 22, [System.Drawing.FontStyle]::Bold)
    $head = New-Object System.Drawing.Font('Arial', 13, [System.Drawing.FontStyle]::Bold)
    $body = New-Object System.Drawing.Font('Arial', 11)
    $small = New-Object System.Drawing.Font('Arial', 9)
    $qr = $null
    $stream = $null
    try {
        if ($Payload.qr) {
            $stream = New-Object System.IO.MemoryStream(,[Convert]::FromBase64String($Payload.qr))
            $qr = [System.Drawing.Image]::FromStream($stream)
        }
        $number = ([int]$Payload.number).ToString('00000')
        $equipment = "$($Payload.equipment) $($Payload.brand) $($Payload.model)".Trim()
        $entry = ([datetime]$Payload.opened_at).ToLocalTime().ToString('dd/MM/yyyy HH:mm')
        $Graphics.DrawString('VGON SOLUÇÕES', $head, $black, 45, 35)
        $Graphics.DrawString("ORDEM DE SERVIÇO #$number", $title, $black, 45, 65)
        $Graphics.DrawLine([System.Drawing.Pens]::Black,45,110,780,110)
        $Graphics.DrawString("Cliente: $($Payload.customer)",$head,$black,[System.Drawing.RectangleF]::new(45,125,550,48))
        $Graphics.DrawString("Equipamento: $equipment",$body,$black,[System.Drawing.RectangleF]::new(45,185,550,48))
        $Graphics.DrawString("Série: $($Payload.serial_number)",$body,$black,45,240)
        $Graphics.DrawString("Entrada: $entry",$body,$black,45,275)
        if($qr){$Graphics.DrawImage($qr,615,125,150,150)}
        $Graphics.DrawString('Equipe técnica',$small,$gray,635,280)
        $Graphics.DrawString('RELATO DO CLIENTE',$head,$black,45,325)
        $Graphics.DrawString([string]$Payload.customer_report,$body,$black,[System.Drawing.RectangleF]::new(45,355,725,100))
        $Graphics.DrawString('AVARIAS',$head,$black,45,465)
        $Graphics.DrawString([string]$Payload.damage,$body,$black,[System.Drawing.RectangleF]::new(45,495,725,65))
        $Graphics.DrawString('ACESSÓRIOS',$head,$black,45,570)
        $Graphics.DrawString([string]$Payload.accessories,$body,$black,[System.Drawing.RectangleF]::new(45,600,725,65))
        $Graphics.DrawLine([System.Drawing.Pens]::DimGray,45,690,780,690)
        $Graphics.DrawString('RECORTAR E FIXAR NO EQUIPAMENTO',$small,$gray,45,700)
        $Graphics.DrawRectangle([System.Drawing.Pens]::Black,45,730,735,240)
        $Graphics.DrawString("VGON  |  OS #$number",$title,$black,60,745)
        $Graphics.DrawString($equipment,$head,$black,[System.Drawing.RectangleF]::new(60,800,520,60))
        $Graphics.DrawString("Série: $($Payload.serial_number)",$body,$black,[System.Drawing.RectangleF]::new(60,865,520,35))
        $Graphics.DrawString("Entrada: $entry",$body,$black,60,910)
        if($qr){$Graphics.DrawImage($qr,610,765,150,150)}
        $Graphics.DrawRectangle([System.Drawing.Pens]::Black,45,990,735,100)
        $Graphics.DrawString("OS #$number - IDENTIFICAÇÃO DOS ACESSÓRIOS",$head,$black,60,1004)
        $Graphics.DrawString([string]$Payload.accessories,$body,$black,[System.Drawing.RectangleF]::new(60,1040,700,45))
    } finally {
        if($qr){$qr.Dispose()};if($stream){$stream.Dispose()}
        $title.Dispose();$head.Dispose();$body.Dispose();$small.Dispose()
    }
}
function Write-Preview($Job) {
    $bitmap = New-Object System.Drawing.Bitmap(827,1169)
    $bitmap.SetResolution(100,100)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.Clear([System.Drawing.Color]::White)
        Draw-Label $graphics $Job.payload
        $previewDir = Join-Path $folder 'previews'
        New-Item -ItemType Directory -Force -Path $previewDir | Out-Null
        $bitmap.Save((Join-Path $previewDir "$($Job.id).png"),[System.Drawing.Imaging.ImageFormat]::Png)
    } finally { $graphics.Dispose();$bitmap.Dispose() }
}
function Send-ToPrinter($Job,[string]$PrinterName) {
    $document = New-Object System.Drawing.Printing.PrintDocument
    try {
        $document.PrinterSettings.PrinterName = $PrinterName
        if(!$document.PrinterSettings.IsValid){throw 'Impressora não encontrada ou indisponível.'}
        $a4 = $document.PrinterSettings.PaperSizes | Where-Object {$_.Kind -eq [System.Drawing.Printing.PaperKind]::A4} | Select-Object -First 1
        if(!$a4){throw 'O driver não oferece papel A4.'}
        $document.DefaultPageSettings.PaperSize = $a4
        $document.DefaultPageSettings.Landscape = $false
        $document.DefaultPageSettings.Color = $false
        $document.PrinterSettings.Copies = 1
        $document.PrintController = New-Object System.Drawing.Printing.StandardPrintController
        $document.DocumentName = "VGON-OS-$($Job.payload.number)-$($Job.id)"
        $script:printPayload = $Job.payload
        $document.add_PrintPage({
            param($sender,$eventArgs)
            $eventArgs.Graphics.TranslateTransform(-$eventArgs.PageSettings.HardMarginX,-$eventArgs.PageSettings.HardMarginY)
            Draw-Label $eventArgs.Graphics $script:printPayload
            $eventArgs.HasMorePages = $false
        })
        $document.Print()
    } finally {$document.Dispose();$script:printPayload=$null}
}
function Invoke-AgentRequest([string]$Path,$Body,$Token) {
    $headers=@{}
    if($Token){$headers['Authorization']="Bearer $Token"}
    Invoke-RestMethod -Method Post -Uri ($script:baseUrl+$Path) -ContentType 'application/json' -Headers $headers -Body ($Body|ConvertTo-Json -Depth 12 -Compress) -TimeoutSec 30
}
if($Mode -eq 'ListPrinters'){[System.Drawing.Printing.PrinterSettings]::InstalledPrinters;return}
if($Mode -eq 'Pair'){
    if(!$Code){throw 'Informe o código de ativação do ERP.'}
    $script:baseUrl=$Server.TrimEnd('/')+'/api/print-agents'
    if($Server -notmatch '^https://' -and $Server -notmatch '^http://(127\.0\.0\.1|localhost)(:\d+)?$'){throw 'Use HTTPS para o ERP remoto.'}
    $pair=Invoke-AgentRequest '/pair' @{code=$Code} $null
    @{server=$Server;token=$pair.token;printer=$Printer;simulation=[bool]$Simulate}|ConvertTo-Json|Set-Content -LiteralPath $ConfigPath -Encoding UTF8
    Write-AgentLog 'Agente pareado.'
    Write-Output "Agente pareado: $($pair.name)"
    return
}
if($Mode -eq 'Test'){
    $job=@{id='teste-a4';payload=@{number=1;equipment='Notebook';brand='Dell';model='Latitude';serial_number='TESTE123';opened_at=(Get-Date).ToString('o');customer='Cliente de teste';customer_report='Teste do layout A4';damage='Risco superficial';accessories='Carregador'}}
    Write-Preview $job
    Write-Output (Join-Path $folder 'previews\teste-a4.png')
    return
}
$config=Get-Content -LiteralPath $ConfigPath -Raw|ConvertFrom-Json
$script:baseUrl=$config.server.TrimEnd('/')+'/api/print-agents'
if($config.server -notmatch '^https://' -and $config.server -notmatch '^http://(127\.0\.0\.1|localhost)(:\d+)?$'){throw 'Use HTTPS para o ERP remoto.'}
Write-AgentLog "Agente iniciado. Simulação: $($config.simulation). Impressora: $($config.printer)"
while($true){
    try{
        $job=Invoke-AgentRequest '/poll' @{printer=$config.printer;simulation=[bool]$config.simulation} $config.token
        if($job -and $job.id){
            $status='uncertain';$errorMessage=''
            try{
                if($config.simulation){Write-Preview $job;$status='simulated'}
                else{
                    $settings=New-Object System.Drawing.Printing.PrinterSettings
                    $settings.PrinterName=$config.printer
                    if(!$settings.IsValid){$status='error';throw 'Impressora indisponível.'}
                    Send-ToPrinter $job $config.printer
                    $status='spooled'
                }
            }catch{$errorMessage=$_.Exception.Message}
            Write-AgentLog "Trabalho $($job.id): $status"
            # Não repetir a impressão em caso de falha ao confirmar. O ERP marcará o resultado incerto.
            Invoke-AgentRequest "/jobs/$($job.id)/finish" @{status=$status;error=$errorMessage} $config.token|Out-Null
        }
    }catch{Write-AgentLog "Falha de comunicação: $($_.Exception.Message)"}
    Start-Sleep -Seconds 5
}
