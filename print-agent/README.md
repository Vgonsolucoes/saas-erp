# VGON Print Agent — Windows

Agente de impressão de OS em A4. Requer Windows PowerShell 5.1 e driver de impressão instalado no Windows. A configuração inicial recomenda simulação.

## Instalador executável

Abra **VGON-Print-Agent-Setup.exe** no servidor Windows, confirme a elevação, informe endereço do ERP e código de ativação, selecione a impressora e clique em Instalar agente. O instalador para produção inicia com impressão física selecionada. Para simular, marque a opção correspondente. O executável inclui os scripts de instalação e agente. O IP padrão da Samsung M4070FR é 192.168.25.204. Se o agente já estiver instalado, o botão Atualizar impressora e modo mantém o pareamento, ajusta a fila Windows e permite desativar a simulação. O instalador usa o driver da impressora selecionada e cria uma fila TCP/IP dedicada quando necessário. Ele ainda não possui assinatura digital.

Para gerar novamente o executável, utilize Build-Installer.ps1 em Windows com .NET Framework 4.x.

## Instalação no servidor

No ERP, abra Manutenção → Impressoras e agentes e gere um código de ativação. Ele expira em dez minutos e pode ser utilizado uma vez. No servidor, verifique o nome da impressora com o comando abaixo.

```powershell
.\VGON-Print-Agent.ps1 -Mode ListPrinters
```

Abra o PowerShell como administrador na pasta extraída e instale com simulação.

```powershell
.\Instalar.ps1 -Server https://erp.vgon.com.br -Code 'CODIGO_DO_ERP' -Printer 'SAMSUNGM4070' -Simulate
```

Use o endereço do ambiente em que o recurso estiver publicado. O instalador registra uma tarefa do Windows iniciada com o sistema, executada sob SYSTEM. O driver e a fila da impressora devem estar disponíveis para essa conta. O agente utiliza exclusivamente conexões HTTPS de saída (HTTP é admitido apenas em localhost).

Os arquivos de configuração, logs e prévias ficam em %ProgramData%\VGON-Print-Agent, com permissões restritas. O painel exibe heartbeat, impressora, modo de operação e status dos trabalhos.

Após conferir a prévia e obter autorização para impressão física, interrompa a tarefa, altere simulation para false no config.json e inicie a tarefa novamente. O resultado enviado à impressora confirma a aceitação pelo spooler do Windows e não a saída física do papel. Resultados incertos exigem conferência antes da reimpressão manual.

## Teste de layout sem ERP

```powershell
.\VGON-Print-Agent.ps1 -Mode Test
```

## Desinstalação

Desative o agente no ERP e, no PowerShell administrativo, execute:

```powershell
Stop-ScheduledTask -TaskName 'VGON Print Agent'
Unregister-ScheduledTask -TaskName 'VGON Print Agent' -Confirm:$false
```

Preserve os logs conforme a necessidade da empresa. O código de ativação não deve ser incluído em arquivos compartilhados.

