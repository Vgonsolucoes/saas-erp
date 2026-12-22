using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Printing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using System.Collections.Generic;

namespace Vgon.PrintAgent
{
    internal sealed class InstallerForm : Form
    {
        private readonly TextBox server = new TextBox { Text = "https://erp.vgon.com.br", Dock = DockStyle.Fill };
        private readonly TextBox code = new TextBox { UseSystemPasswordChar = true, Dock = DockStyle.Fill, MaxLength = 64 };
        private readonly ComboBox printer = new ComboBox { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDown };
        private readonly TextBox printerIp = new TextBox { Text = "192.168.25.204", Dock = DockStyle.Fill };
        private readonly bool configured = File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "VGON-Print-Agent", "config.json"));
        private readonly CheckBox simulation = new CheckBox { Text = "Modo de simulação (gera prévia, sem impressão física)", Checked = false, AutoSize = true };
        private readonly Label status = new Label { AutoSize = true, MaximumSize = new Size(500, 0), Text = "Gere o código em Manutenção > Impressoras e agentes." };
        private readonly Button install = new Button { Text = "Instalar agente", AutoSize = true, Height = 38, Padding = new Padding(12, 5, 12, 5) };

        public InstallerForm()
        {
            Text = "Instalador | VGON Print Agent";
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(580, 460);
            MinimumSize = new Size(600, 500);
            Font = new Font("Segoe UI", 10);
            var root = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(24), ColumnCount = 1, RowCount = 13, AutoSize = true };
            root.Controls.Add(new Label { Text = "VGON Print Agent", Font = new Font("Segoe UI", 19, FontStyle.Bold), AutoSize = true, ForeColor = Color.FromArgb(31, 41, 55) });
            root.Controls.Add(new Label { Text = "Impressão automática de ordens de serviço em A4", AutoSize = true, Padding = new Padding(0, 0, 0, 12) });
            root.Controls.Add(new Label { Text = "Endereço do ERP", AutoSize = true });
            root.Controls.Add(server);
            root.Controls.Add(new Label { Text = "Código de ativação", AutoSize = true, Padding = new Padding(0, 7, 0, 0) });
            root.Controls.Add(code);
            root.Controls.Add(new Label { Text = "Impressora do Windows", AutoSize = true, Padding = new Padding(0, 7, 0, 0) });
            foreach (string name in PrinterSettings.InstalledPrinters) printer.Items.Add(name);
            string samsung = printer.Items.Cast<string>().FirstOrDefault(name => name.IndexOf("Samsung", StringComparison.OrdinalIgnoreCase) >= 0);
            printer.Text = samsung ?? new PrinterSettings().PrinterName;
            root.Controls.Add(printer);
            root.Controls.Add(new Label {Text = "IP da impressora (vazio para manter a fila do Windows)", AutoSize = true, Padding = new Padding(0,7,0,0)});
            root.Controls.Add(printerIp);
            root.Controls.Add(simulation);
            if (configured)
            {
                server.Enabled = false;
                code.Enabled = false;
                try
                {
                    var config = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "VGON-Print-Agent", "config.json")));
                    server.Text = Convert.ToString(config["server"]);
                    printer.Text = Convert.ToString(config["printer"]);
                    simulation.Checked = Convert.ToBoolean(config["simulation"]);
                }
                catch { status.Text = "Não foi possível ler todas as configurações existentes."; }
                install.Text = "Atualizar impressora e modo";
                status.Text = "Agente instalado. Desmarque a simulação para impressão física.";
            }
            root.Controls.Add(status);
            root.Controls.Add(install);
            Controls.Add(root);
            AcceptButton = install;
            server.TextChanged += (sender, args) => { if (!configured) { Uri address; simulation.Checked = Uri.TryCreate(server.Text, UriKind.Absolute, out address) && address.IsLoopback; } };
            install.Click += InstallClicked;
        }

        private async void InstallClicked(object sender, EventArgs e)
        {
            Uri uri;
            if (!Uri.TryCreate(server.Text.Trim(), UriKind.Absolute, out uri) ||
                (uri.Scheme != "https" && !(uri.Scheme == "http" && uri.IsLoopback)) ||
                !String.IsNullOrEmpty(uri.UserInfo) || uri.AbsolutePath != "/" ||
                !String.IsNullOrEmpty(uri.Query) || !String.IsNullOrEmpty(uri.Fragment))
            {
                status.Text = "Informe a origem HTTPS do ERP (HTTP apenas em localhost).";
                return;
            }
            string activation = code.Text.Trim();
            if (!configured && (activation.Length != 64 || activation.Any(c => !Uri.IsHexDigit(c))))
            {
                status.Text = "Informe um código de ativação válido de 64 caracteres.";
                return;
            }
            if (String.IsNullOrWhiteSpace(printer.Text))
            {
                status.Text = "Informe o nome da impressora.";
                return;
            }
            string ip = printerIp.Text.Trim();
            IPAddress parsed;
            if ((!String.IsNullOrEmpty(ip) || configured) && (!IPAddress.TryParse(ip,out parsed) || parsed.AddressFamily != AddressFamily.InterNetwork))
            {
                status.Text = "Informe um endereço IPv4 válido.";
                return;
            }
            string printerName = printer.Text.Trim();
            bool simulate = simulation.Checked;
            install.Enabled = false;
            status.Text = "Instalando e registrando inicialização automática...";
            try
            {
                string result = await Task.Run(() => Install(uri.GetLeftPart(UriPartial.Authority), activation, printerName, ip, simulate, configured));
                code.Clear();
                status.Text = "Instalação concluída. Confira o agente no ERP.";
                MessageBox.Show(this, result, "VGON Print Agent", MessageBoxButtons.OK, MessageBoxIcon.Information);
                Close();
            }
            catch (Exception ex)
            {
                status.Text = "Instalação não concluída.";
                MessageBox.Show(this, ex.Message, "VGON Print Agent", MessageBoxButtons.OK, MessageBoxIcon.Error);
                install.Enabled = true;
            }
        }

        private static void Extract(string filename, string directory)
        {
            using (Stream source = Assembly.GetExecutingAssembly().GetManifestResourceStream(filename))
            {
                if (source == null) throw new InvalidOperationException("Arquivo interno ausente: " + filename);
                using (var target = new FileStream(Path.Combine(directory, filename), FileMode.CreateNew))
                    source.CopyTo(target);
            }
        }

        private static string Install(string server, string code, string printer, string ip, bool simulation, bool reconfigure)
        {
            string directory = Path.Combine(Path.GetTempPath(), "VGON-Install-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(directory);
            try
            {
                Extract("Instalar.ps1", directory);
                Extract("VGON-Print-Agent.ps1", directory);
                Extract("Configurar-Impressora.ps1", directory);
                string ps = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), @"WindowsPowerShell\v1.0\powershell.exe");
                var info = new ProcessStartInfo
                {
                    FileName = ps,
                    WorkingDirectory = directory,
                    Arguments = reconfigure ? "-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -Command \"try { & './Configurar-Impressora.ps1' -Printer $env:VGON_SETUP_PRINTER -PrinterIp $env:VGON_SETUP_IP -Simulation:($env:VGON_SETUP_SIMULATE -eq 'true'); exit 0 } catch { Write-Error $_; exit 1 }\"" : "-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -Command \"try { & './Instalar.ps1' -Server $env:VGON_SETUP_SERVER -Code $env:VGON_SETUP_CODE -Printer $env:VGON_SETUP_PRINTER -PrinterIp $env:VGON_SETUP_IP -Simulate:($env:VGON_SETUP_SIMULATE -eq 'true'); exit 0 } catch { Write-Error $_; exit 1 }\"",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                info.EnvironmentVariables["VGON_SETUP_SERVER"] = server;
                info.EnvironmentVariables["VGON_SETUP_CODE"] = code;
                info.EnvironmentVariables["VGON_SETUP_PRINTER"] = printer;
                info.EnvironmentVariables["VGON_SETUP_IP"] = ip;
                info.EnvironmentVariables["VGON_SETUP_SIMULATE"] = simulation ? "true" : "false";
                using (Process process = Process.Start(info))
                {
                    var stdout = process.StandardOutput.ReadToEndAsync();
                    var stderr = process.StandardError.ReadToEndAsync();
                    process.WaitForExit();
                    if (process.ExitCode != 0)
                        {
                        string detail = (String.IsNullOrEmpty(code) ? stderr.Result : stderr.Result.Replace(code, "[código protegido]"));
                        if (detail.Contains("Cannot POST /api/print-agents/pair") || detail.Contains("statusCode\":404"))
                            throw new InvalidOperationException("O ERP informado ainda não possui o Agente de Impressão publicado. Para testar neste computador, use http://127.0.0.1:5001 e gere o código nesse mesmo ambiente.");
                        if (detail.Contains("statusCode\":401") || detail.Contains("Código inválido ou expirado"))
                            throw new InvalidOperationException("Código inválido, vencido ou já utilizado. Gere um novo código no ERP informado.");
                        throw new InvalidOperationException("Falha na instalação. " + detail);
                    }
                    return (String.IsNullOrEmpty(code) ? stdout.Result : stdout.Result.Replace(code, "[código protegido]"));
                }
            }
            finally
            {
                foreach (string filename in new[] { "Instalar.ps1", "VGON-Print-Agent.ps1", "Configurar-Impressora.ps1" })
                {
                    string path = Path.Combine(directory, filename);
                    if (File.Exists(path)) File.Delete(path);
                }
                if (Directory.Exists(directory)) Directory.Delete(directory, false);
            }
        }

        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new InstallerForm());
        }
    }
}

