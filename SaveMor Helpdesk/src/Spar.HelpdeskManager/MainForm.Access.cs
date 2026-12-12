using System.Diagnostics;
using System.Drawing;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.ServiceProcess;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Win32;

namespace SaveMor.HelpdeskManager;

/// <summary>
/// Network access: how phones and PCs reach all four sites (corporate and IR helpdesk, live and test), from the office network and
/// from outside. Same file in both managers (only the namespace differs): SPAR Workplace\src\Spar.WorkplaceManager\MainForm.Access.cs (the corporate manager; SPAR Workplace\src\Spar.Manager is the old SQL Server one).
/// Outside access goes through Cloudflare Tunnel: no router port is opened and it gives the https address phones need to install the app.
/// </summary>
public sealed partial class MainForm
{
    private const string AccessFile = @"C:\SPAR\network-access.json", CfExe = @"C:\SPAR\Tools\cloudflared.exe";
    private const string CfUrl = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe";

    private sealed class AccessRow
    {
        public required string Name, Service; public required int DefaultPort; public required bool Test; public int Port;
        public readonly Label State = new() { AutoSize = true, Margin = new Padding(0, 6, 12, 6), MaximumSize = new Size(150, 0) };
        public readonly LinkLabel Office = new() { AutoSize = true, Margin = new Padding(0, 6, 12, 6) };
        public readonly TextBox Internet = new() { Width = 190, Margin = new Padding(0, 3, 6, 3), PlaceholderText = "https://…" };
        public readonly Label Result = new() { AutoSize = true, Margin = new Padding(0, 6, 8, 6), MaximumSize = new Size(110, 0) };
        public Button? TempButton; public Process? Temp;
    }
    private readonly AccessRow[] _access =
    [
        new() { Name = "Corporate – live", Service = "SparLifecycle", DefaultPort = 80, Test = false },
        new() { Name = "Corporate – test", Service = "SparLifecycleTest", DefaultPort = 8080, Test = true },
        new() { Name = "IR Helpdesk – live", Service = "SparHelpdesk", DefaultPort = 8090, Test = false },
        new() { Name = "IR Helpdesk – test", Service = "SparHelpdeskTest", DefaultPort = 8091, Test = true },
    ];
    private readonly Label _accessNet = new() { AutoSize = true, MaximumSize = new Size(900, 0), Margin = new Padding(0, 0, 0, 8) };
    private readonly Label _accessTunnel = new() { AutoSize = true, MaximumSize = new Size(900, 0), Margin = new Padding(0, 4, 0, 8) };
    private static readonly HttpClient AccessHttp = new(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false }) { Timeout = TimeSpan.FromSeconds(10) };

    /// <summary>The address other devices use: an active adapter with a gateway, not a VPN or virtual one.</summary>
    private static (string Ip, string Adapter, bool WiFi, bool Dhcp)? BestAddress()
    {
        try
        {
            foreach (var n in NetworkInterface.GetAllNetworkInterfaces().Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType is not (NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel)))
            {
                if (Regex.IsMatch(n.Description + " " + n.Name, "virtual|vmware|hyper-v|vethernet|vpn|fortinet|forticlient|tap-|wireguard|bluetooth", RegexOptions.IgnoreCase)) continue;
                var p = n.GetIPProperties();
                if (!p.GatewayAddresses.Any(g => g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any))) continue;
                var a = p.UnicastAddresses.FirstOrDefault(u => u.Address.AddressFamily == AddressFamily.InterNetwork);
                if (a != null) return (a.Address.ToString(), n.Name, n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211, a.PrefixOrigin == PrefixOrigin.Dhcp);
            }
        }
        catch (NetworkInformationException) { /* shown as "no network" */ }
        return null;
    }
    private static string? WifiName()
    {
        try
        {
            using var p = Process.Start(new ProcessStartInfo("netsh", "wlan show interfaces") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true })!;
            var m = Regex.Match(p.StandardOutput.ReadToEnd(), @"^\s*SSID\s*:\s*(.+)$", RegexOptions.Multiline);
            return m.Success ? m.Groups[1].Value.Trim() : null;
        }
        catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception) { return null; }
    }
    private static async Task<bool> PortOpen(string host, int port)
    {
        using var c = new TcpClient();
        try { await c.ConnectAsync(host, port).WaitAsync(TimeSpan.FromSeconds(2)); return true; }
        catch (Exception e) when (e is SocketException or System.TimeoutException) { return false; }
    }
    /// <summary>The port in the site's own settings; the installer's default when it cannot be read.</summary>
    private static int SitePort(AccessRow r)
    {
        try
        {
            using var k = Registry.LocalMachine.OpenSubKey($@"SYSTEM\CurrentControlSet\Services\{r.Service}");
            var image = (k?.GetValue("ImagePath") as string)?.Trim('"'); if (image == null) return r.DefaultPort;
            var dir = Path.GetDirectoryName(Environment.ExpandEnvironmentVariables(image))!;
            foreach (var f in new[] { "appsettings.Production.json", "appsettings.json" })
            {
                var file = Path.Combine(dir, f); if (!File.Exists(file)) continue;
                var m = Regex.Match(File.ReadAllText(file), @"""(?:Urls|Url)""\s*:\s*""http://[^""]*?:(\d+)");
                if (m.Success) return int.Parse(m.Groups[1].Value);
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Security.SecurityException) { /* the default below */ }
        return r.DefaultPort;
    }
    private static ServiceControllerStatus? SvcState(string name)
    {
        try { using var s = new ServiceController(name); return s.Status; }
        catch (InvalidOperationException) { return null; }
    }
    private Dictionary<string, string> AccessLoad()
    {
        try { return File.Exists(AccessFile) ? JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(AccessFile)) ?? [] : []; }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { return []; }
    }
    private static string OfficeUrl(string ip, int port) => "http://" + ip + (port == 80 ? "" : ":" + port) + "/";

    private TabPage BuildAccessTab()
    {
        var tab = new TabPage("Network access") { Padding = new Padding(14), BackColor = Color.White, AutoScroll = true };
        var flow = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.TopDown, WrapContents = false };
        Label Head(string t) => new() { Text = t, AutoSize = true, Font = new Font("Segoe UI Semibold", 10.5f), Margin = new Padding(0, 10, 0, 4) };
        Label Note(string t) => new() { Text = t, AutoSize = true, MaximumSize = new Size(900, 0), Margin = new Padding(0, 0, 0, 8), ForeColor = Color.FromArgb(80, 90, 88) };

        flow.Controls.Add(Head("Office network and Wi-Fi"));
        flow.Controls.Add(_accessNet);
        var saved = AccessLoad();
        var grid = new TableLayoutPanel { AutoSize = true, ColumnCount = 6, Margin = new Padding(0, 0, 0, 8) };
        foreach (var h in new[] { "Site", "Status", "Office address (for phones)", "Internet address", "Internet check", "" }) grid.Controls.Add(new Label { Text = h, AutoSize = true, Font = new Font("Segoe UI Semibold", 9f), Margin = new Padding(0, 0, 12, 4) });
        foreach (var r in _access)
        {
            r.Port = SitePort(r);
            if (saved.TryGetValue(r.Service, out var url)) r.Internet.Text = url;
            r.Office.LinkClicked += (_, _) => { if (r.Office.Tag is string u) Process.Start(new ProcessStartInfo(u) { UseShellExecute = true }); };
            grid.Controls.Add(new Label { Text = r.Name, AutoSize = true, Margin = new Padding(0, 6, 12, 6) });
            grid.Controls.Add(r.State); grid.Controls.Add(r.Office); grid.Controls.Add(r.Internet); grid.Controls.Add(r.Result);
            if (r.Test) { r.TempButton = ActionButton("Temporary link"); r.TempButton.Click += async (_, _) => await TempLinkAsync(r); grid.Controls.Add(r.TempButton); }
            else grid.Controls.Add(new Label { AutoSize = true });
        }
        flow.Controls.Add(grid);
        var check = ActionButton("Check now"); check.Click += async (_, _) => await CheckAccessAsync();
        var copy = ActionButton("Copy all addresses"); copy.Click += (_, _) => CopyAccess();
        var fw = ActionButton("Allow sites on the office network"); fw.Click += async (_, _) => await OpenFirewallAsync();
        var save = ActionButton("Save internet addresses"); save.Click += async (_, _) => { SaveAccess(); await CheckAccessAsync(); };
        var reset = ActionButton("Reset app caches"); reset.Click += async (_, _) => await ResetAppCachesAsync();
        var bar = new FlowLayoutPanel { AutoSize = true, WrapContents = true, Margin = new Padding(0, 0, 0, 8) }; bar.Controls.AddRange([check, copy, fw, save, reset]);
        flow.Controls.Add(bar);
        flow.Controls.Add(Note("If the office address opens on this PC but not on a phone on the same Wi-Fi, the Wi-Fi network is blocking devices from each other (guest or client isolation): ask whoever manages the network to allow it, or use the internet address. A phone on mobile data can only use the internet address. Installing the app and phone notifications need an https address."));

        flow.Controls.Add(Head("Internet access: Cloudflare Tunnel (permanent)"));
        flow.Controls.Add(_accessTunnel);
        flow.Controls.Add(Note("1. Create a free Cloudflare account and add a domain to it.   2. In Cloudflare: Zero Trust > Networks > Tunnels > Create a tunnel (Cloudflared) and copy its token.   3. Click Connect tunnel below and paste the token.\n4. In the tunnel, add one Public Hostname per site you want reachable, for example spar.yourdomain → http://localhost:80, spar-test → http://localhost:8080, helpdesk → http://localhost:8090, helpdesk-test → http://localhost:8091.   5. Enter those https addresses in the table above and click Save."));
        var connect = ActionButton("Connect tunnel…"); connect.Click += async (_, _) => await ConnectTunnelAsync();
        var remove = ActionButton("Remove tunnel"); remove.Click += async (_, _) => await RemoveTunnelAsync();
        var bar2 = new FlowLayoutPanel { AutoSize = true, Margin = new Padding(0, 0, 0, 8) }; bar2.Controls.AddRange([connect, remove]);
        flow.Controls.Add(bar2);
        flow.Controls.Add(Note("Temporary link (test sites only): a random https address for trying the sites on a phone straight away, with no account or domain. Anyone who has the link sees the sign-in page. It stops when you click Stop or close this manager, and the address changes every time."));
        tab.Controls.Add(flow);
        tab.Enter += async (_, _) => await CheckAccessAsync();
        FormClosed += (_, _) => { foreach (var r in _access) StopTemp(r); };
        return tab;
    }

    private async Task CheckAccessAsync()
    {
        var best = BestAddress();
        if (best is { } b)
        {
            var wifi = b.WiFi ? WifiName() : null;
            Set(_accessNet, $"This PC is on {(b.WiFi ? $"Wi-Fi \"{wifi ?? b.Adapter}\"" : $"the wired network ({b.Adapter})")} with address {b.Ip}. Phones must be on the same network." + (b.Dhcp ? " This address is given automatically and can change: ask whoever manages the network to reserve it for this PC." : ""), b.Dhcp ? Color.FromArgb(160, 95, 0) : Color.FromArgb(0, 120, 70));
        }
        else Set(_accessNet, "This PC has no active network connection.", Color.FromArgb(180, 35, 24));
        foreach (var r in _access)
        {
            var st = SvcState(r.Service);
            if (st == null) { Set(r.State, "Not installed", Color.Gray); r.Office.Text = "—"; r.Office.Tag = null; Set(r.Result, "", Color.Gray); continue; }
            if (best is { } a) { var u = OfficeUrl(a.Ip, r.Port); r.Office.Text = u; r.Office.Tag = u; } else { r.Office.Text = "—"; r.Office.Tag = null; }
            if (st != ServiceControllerStatus.Running) Set(r.State, "Stopped", Color.FromArgb(180, 35, 24));
            else if (best is { } c && await PortOpen(c.Ip, r.Port)) Set(r.State, "Running, open on the network", Color.FromArgb(0, 120, 70));
            else Set(r.State, "Running, but not answering on the network address", Color.FromArgb(160, 95, 0));
            var addr = r.Internet.Text.Trim();
            if (addr.Length == 0) { Set(r.Result, r.Temp == null ? "Not set up" : "", Color.Gray); continue; }
            try { using var res = await AccessHttp.GetAsync(addr); Set(r.Result, (int)res.StatusCode < 500 && (int)res.StatusCode != 404 ? "Reachable" : "Error " + (int)res.StatusCode, (int)res.StatusCode < 500 && (int)res.StatusCode != 404 ? Color.FromArgb(0, 120, 70) : Color.FromArgb(180, 35, 24)); }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException or UriFormatException or InvalidOperationException) { Set(r.Result, "Not reachable", Color.FromArgb(180, 35, 24)); }
        }
        var cf = SvcState("cloudflared");
        Set(_accessTunnel, cf == null ? "Not connected: this PC cannot be reached from outside yet." : $"Tunnel service: {cf}." + (cf == ServiceControllerStatus.Running ? " Sites are reachable from outside through the hostnames set in Cloudflare." : " Start it, or connect again."),
            cf == ServiceControllerStatus.Running ? Color.FromArgb(0, 120, 70) : Color.FromArgb(160, 95, 0));
    }
    private void CopyAccess()
    {
        var sb = new StringBuilder();
        foreach (var r in _access.Where(r => r.Office.Tag != null)) sb.AppendLine($"{r.Name}: {r.Office.Tag}" + (r.Internet.Text.Trim() is { Length: > 0 } i ? $"  |  {i}" : ""));
        if (sb.Length > 0) Clipboard.SetText(sb.ToString());
    }
    private void SaveAccess()
    {
        var map = new Dictionary<string, string>();
        foreach (var r in _access)
        {
            var u = r.Internet.Text.Trim().TrimEnd('/'); if (u.Length == 0 || r.Temp != null) continue;
            if (!Uri.TryCreate(u, UriKind.Absolute, out var x) || x.Scheme != "https") { MessageBox.Show(this, $"{r.Name}: the internet address must start with https://", "Network access", MessageBoxButtons.OK, MessageBoxIcon.Warning); return; }
            map[r.Service] = u;
        }
        Directory.CreateDirectory(Path.GetDirectoryName(AccessFile)!);
        File.WriteAllText(AccessFile, JsonSerializer.Serialize(map, new JsonSerializerOptions { WriteIndented = true }));
    }
    /// <summary>Open portal apps see the new date and clear their saved app files once. No data is lost: everything lives on the server.</summary>
    private async Task ResetAppCachesAsync()
    {
        await RunPowerShell("Reset app caches", "foreach ($s in 'SparHelpdesk','SparHelpdeskTest') { $svc = Get-CimInstance Win32_Service -Filter \"Name='$s'\"; if ($svc) { $d = Join-Path (Split-Path $svc.PathName.Trim([char]34)) 'App_Data'; if (Test-Path $d) { Set-Content -Path (Join-Path $d 'cache-reset.txt') -Value (Get-Date -Format s); Write-Output \"$s: apps will refresh their saved files the next time they open.\" } } }",
            "Tell every installed Partner Portal app to clear its saved app files the next time it opens?\n\nUse this if phones keep showing an old version. Nothing on the server changes.");
    }
    private async Task OpenFirewallAsync()
    {
        var ports = string.Join(",", _access.Where(r => SvcState(r.Service) != null).Select(r => r.Port));
        await RunPowerShell("Allow the sites on the office network",
            $"foreach ($p in {ports}) {{ $n = \"SPAR site port $p\"; Get-NetFirewallRule -DisplayName $n -ErrorAction SilentlyContinue | Remove-NetFirewallRule; New-NetFirewallRule -DisplayName $n -Direction Inbound -Protocol TCP -LocalPort $p -Action Allow -Profile Domain,Private | Out-Null; Write-Output \"Port $p allowed (Domain and Private networks).\" }}; " +
            "Get-NetConnectionProfile | ForEach-Object { Write-Output (\"Network '\" + $_.Name + \"' is set to \" + $_.NetworkCategory) }",
            "Allow these sites through Windows Firewall for devices on the office network?\n\nPorts: " + ports + "\n\nThis does not open them to the internet.");
    }
    /// <summary>Downloads cloudflared once, from Cloudflare's own release page, when the person asks for a tunnel.</summary>
    private static string CfEnsureScript =>
        $"$exe = '{CfExe}'; if (-not (Test-Path $exe)) {{ New-Item -ItemType Directory -Force (Split-Path $exe) | Out-Null; [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Write-Output 'Downloading cloudflared from Cloudflare...'; Invoke-WebRequest '{CfUrl}' -OutFile $exe -UseBasicParsing; " +
        "$s = Get-AuthenticodeSignature $exe; if ($s.SignerCertificate -and $s.SignerCertificate.Subject -notmatch 'Cloudflare') { Remove-Item $exe -Force; throw 'The download is signed by someone else, so it was removed.' }; Write-Output ('Signature check: ' + $s.Status) }; ";
    private async Task ConnectTunnelAsync()
    {
        var token = AskSecret("Connect tunnel", "Paste the tunnel token from Cloudflare (Zero Trust > Networks > Tunnels):"); if (string.IsNullOrWhiteSpace(token)) return;
        await RunPowerShell("Connect Cloudflare Tunnel",
            CfEnsureScript + "if (Get-Service cloudflared -ErrorAction SilentlyContinue) { & $exe service uninstall | Out-Null; Start-Sleep 2 }; & $exe service install $env:SPAR_CF_TOKEN; if ($LASTEXITCODE -ne 0) { throw 'The tunnel could not be connected. Check the token.' }; Write-Output 'Tunnel connected. It starts with Windows.'",
            "This downloads cloudflared from Cloudflare if needed and installs it as a Windows service, so this PC connects out to Cloudflare.\n\nOnly the sites you add as Public Hostnames in Cloudflare become reachable from the internet. Continue?",
            new Dictionary<string, string> { ["SPAR_CF_TOKEN"] = token.Trim() });
        await CheckAccessAsync();
    }
    private async Task RemoveTunnelAsync()
    {
        if (SvcState("cloudflared") == null) return;
        await RunPowerShell("Remove Cloudflare Tunnel", $"$exe = '{CfExe}'; if (Test-Path $exe) {{ & $exe service uninstall }} else {{ & cloudflared service uninstall }}; Write-Output 'Tunnel removed.'", "Remove the tunnel? Nobody will reach these sites from outside until it is connected again.");
        await CheckAccessAsync();
    }
    private string? AskSecret(string title, string text)
    {
        using var f = new Form { Text = title, Width = 560, Height = 190, FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterParent, MaximizeBox = false, MinimizeBox = false };
        var l = new Label { Text = text, Left = 14, Top = 14, Width = 510, Height = 36 };
        var t = new TextBox { Left = 14, Top = 54, Width = 510, UseSystemPasswordChar = true };
        var ok = new Button { Text = "OK", Left = 368, Top = 92, Width = 76, DialogResult = DialogResult.OK };
        var no = new Button { Text = "Cancel", Left = 448, Top = 92, Width = 76, DialogResult = DialogResult.Cancel };
        f.Controls.AddRange([l, t, ok, no]); f.AcceptButton = ok; f.CancelButton = no;
        return f.ShowDialog(this) == DialogResult.OK ? t.Text : null;
    }
    private async Task TempLinkAsync(AccessRow r)
    {
        if (r.Temp != null) { StopTemp(r); r.Internet.Text = AccessLoad().GetValueOrDefault(r.Service, ""); await CheckAccessAsync(); return; }
        if (SvcState(r.Service) != ServiceControllerStatus.Running) { MessageBox.Show(this, $"{r.Name} is not running.", "Temporary link", MessageBoxButtons.OK, MessageBoxIcon.Information); return; }
        if (!File.Exists(CfExe) && !await RunPowerShell("Download cloudflared", CfEnsureScript, "This downloads cloudflared from Cloudflare, once. Continue?")) return;
        if (!Confirm($"Create a temporary internet link to {r.Name}?\n\nAnyone who has the link can see its sign-in page. It stops when you click Stop or close this manager.")) return;
        var psi = new ProcessStartInfo(CfExe) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = true, RedirectStandardOutput = true };
        foreach (var a in new[] { "tunnel", "--no-autoupdate", "--url", $"http://localhost:{r.Port}" }) psi.ArgumentList.Add(a);
        var p = new Process { StartInfo = psi, EnableRaisingEvents = true };
        var found = new TaskCompletionSource<string?>(TaskCreationOptions.RunContinuationsAsynchronously);
        void Line(string? s) { var m = s == null ? null : Regex.Match(s, @"https://[a-z0-9-]+\.trycloudflare\.com"); if (m is { Success: true }) found.TrySetResult(m.Value); }
        p.ErrorDataReceived += (_, e) => Line(e.Data); p.OutputDataReceived += (_, e) => Line(e.Data);
        p.Exited += (_, _) => found.TrySetResult(null);
        p.Start(); p.BeginErrorReadLine(); p.BeginOutputReadLine();
        r.Temp = p; r.TempButton!.Text = "Stop link"; Set(r.Result, "Starting…", Color.Gray);
        var url = await Task.WhenAny(found.Task, Task.Delay(TimeSpan.FromSeconds(45))) == found.Task ? await found.Task : null;
        if (url == null) { StopTemp(r); Set(r.Result, "Could not start", Color.FromArgb(180, 35, 24)); return; }
        r.Internet.Text = url; Set(r.Result, "Temporary link on", Color.FromArgb(0, 120, 70));
        Clipboard.SetText(url);
    }
    private static void StopTemp(AccessRow r)
    {
        try { if (r.Temp is { HasExited: false } p) p.Kill(true); } catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception) { /* already gone */ }
        r.Temp?.Dispose(); r.Temp = null; if (r.TempButton != null) r.TempButton.Text = "Temporary link";
    }
}
