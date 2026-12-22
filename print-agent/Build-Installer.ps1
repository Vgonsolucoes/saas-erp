param([string]$OutputPath = (Join-Path $PSScriptRoot 'VGON-Print-Agent-Setup.exe'))
$ErrorActionPreference='Stop'
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if(!(Test-Path -LiteralPath $csc)){throw 'Compilador do .NET Framework não encontrado.'}
$target=[IO.Path]::GetFullPath($OutputPath)
& $csc /nologo /target:winexe /optimize+ "/out:$target" "/win32manifest:$PSScriptRoot\installer.manifest" '/reference:System.Windows.Forms.dll' '/reference:System.Drawing.dll' '/reference:System.Web.Extensions.dll' "/resource:$PSScriptRoot\Instalar.ps1,Instalar.ps1" "/resource:$PSScriptRoot\VGON-Print-Agent.ps1,VGON-Print-Agent.ps1" "/resource:$PSScriptRoot\Configurar-Impressora.ps1,Configurar-Impressora.ps1" "$PSScriptRoot\Installer.cs"
if($LASTEXITCODE){throw 'Falha ao compilar instalador.'}
Get-Item -LiteralPath $target

