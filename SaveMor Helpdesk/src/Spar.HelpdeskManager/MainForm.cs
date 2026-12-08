using System.Diagnostics;
using System.Security.Cryptography;
using System.ServiceProcess;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;

namespace SaveMor.HelpdeskManager;

/// <summary>
/// SaveMor Partner Portal Manager – install, update, run, back up and look after the SaveMor Partner Portal
/// (its own service, its own database). The corporate system has its own SPAR Server Manager.
/// </summary>
public sealed partial class MainForm : Form
{
    private static readonly Color Brand = Color.FromArgb(236, 48, 63), BrandDark = Color.FromArgb(163, 20, 31), Green = Color.FromArgb(0, 132, 62),
        Red = Color.FromArgb(180, 35, 24), Amber = Color.FromArgb(154, 91, 0), Ink = Color.FromArgb(30, 36, 33), Muted = Color.FromArgb(90, 101, 96),
        Panel = Color.FromArgb(250, 247, 247);

    private HdInstallation _inst = HdInstallation.Detect();
    private HdInstallation.Instance Cur => _which.SelectedIndex == 1 ? _inst.Test : _inst.Live;
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(3) };
    private readonly System.Windows.Forms.Timer _timer = new() { Interval = 4000 };
    private bool _busy, _checking, _filling;
    private DateTime _lastDbCheck = DateTime.MinValue, _lastVersionCheck = DateTime.MinValue;
    private int _sqlMemoryMb;

    // which helpdesk (live or test)
    private readonly ComboBox _which = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 330, Font = new Font("Segoe UI", 10f), Margin = new Padding(0, 3, 16, 6) };

    // status
    private readonly Label _svc = Val(), _sqlSvc = Val(), _web = Val(), _office = Val(), _internet = Val(), _dbs = Val(), _users = Val(), _push = Val(),
        _version = Val(), _other = Val(), _mem = Val(), _setup = Val(), _bak = Val(), _where = Val();
    private readonly LinkLabel _url = new() { AutoSize = true, Font = new Font("Segoe UI", 9.5f), Margin = new Padding(3, 4, 3, 4) };
    private readonly Button _copyKey = SmallButton("Copy key");
    private string? _setupKey;

    // actions
    private readonly Button _start = ActionButton("Start"), _stop = ActionButton("Stop"), _restart = ActionButton("Restart"), _startSql = ActionButton("Start SQL Server"),
        _open = ActionButton("Open helpdesk"), _backup = ActionButton("Back up now"), _backups = ActionButton("Backups folder"),
        _events = ActionButton("Recent log entries"), _settings = ActionButton("Settings file");

    // install / update
    private readonly TextBox _port = Input("8090");
    private readonly Button _install = BigButton("Install / Update");
    private readonly Label _installNote = Note("");

    // log
    private readonly TabControl _tabs = new() { Dock = DockStyle.Fill, Font = new Font("Segoe UI", 9.5f), Padding = new Point(14, 5) };
    private readonly TabPage _logTab = new("Log");
    private readonly TextBox _log = new()
    {
        Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Both, WordWrap = false, Dock = DockStyle.Fill,
        BackColor = Color.FromArgb(28, 16, 18), ForeColor = Color.FromArgb(240, 228, 229), Font = new Font("Consolas", 9.5f), BorderStyle = BorderStyle.None,
    };

    public MainForm()
    {
        Text = "SaveMor Partner Portal Manager";
        Icon = new Icon(typeof(MainForm).Assembly.GetManifestResourceStream("SaveMor.HelpdeskManager.savemor.ico")!);
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(900, 700);
        Size = new Size(1140, 940);
        BackColor = Color.White;
        Font = new Font("Segoe UI", 9.5f);
        AutoScaleMode = AutoScaleMode.Dpi;

        Controls.Add(BuildTabs());
        Controls.Add(BuildActions());
        Controls.Add(BuildStatus());
        Controls.Add(BuildHeader());

        WireEvents();
        FillInstances();
        _timer.Tick += async (_, _) => await RefreshStatusAsync();
        Shown += async (_, _) => { await RefreshStatusAsync(); _timer.Start(); };
        FormClosing += (_, e) => { if (_busy && MessageBox.Show(this, "A task is still running. Close anyway?", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.No) e.Cancel = true; };
    }

    // ================================================================= layout

    private Control BuildHeader()
    {
        var p = new Panel { Dock = DockStyle.Top, Height = 88, BackColor = Brand };
        var bar = new Panel { Dock = DockStyle.Bottom, Height = 5, BackColor = Green };
        var plate = new Panel { BackColor = Color.White, Location = new Point(14, 14), Size = new Size(190, 54), Padding = new Padding(8, 6, 8, 6) };
        plate.Controls.Add(new PictureBox { Image = Image.FromStream(typeof(MainForm).Assembly.GetManifestResourceStream("SaveMor.HelpdeskManager.savemor-logo.jpg")!), SizeMode = PictureBoxSizeMode.Zoom, Dock = DockStyle.Fill });
        var t = new Label { Text = "SaveMor Partner Portal Manager", ForeColor = Color.White, Font = new Font("Segoe UI Semibold", 16f), AutoSize = true, Location = new Point(220, 10) };
        var s = new Label { Text = "SaveMor Partner Portal – status, users, backups, install and update", ForeColor = Color.FromArgb(255, 232, 234), Font = new Font("Segoe UI", 9.5f), AutoSize = true, Location = new Point(222, 52) };
        p.Controls.AddRange([plate, t, s, bar]);
        return p;
    }

    private Control BuildStatus()
    {
        var box = new GroupBox { Text = "Status", Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(12, 6, 12, 8), Font = new Font("Segoe UI Semibold", 9.5f), ForeColor = Ink };
        var t = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 2, Font = new Font("Segoe UI", 9.5f) };
        t.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 170));
        t.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        void Row(string name, Control value)
        {
            t.Controls.Add(new Label { Text = name, ForeColor = Muted, AutoSize = true, Margin = new Padding(3, 4, 3, 4) });
            t.Controls.Add(value);
        }
        var whichRow = new FlowLayoutPanel { AutoSize = true, Margin = Padding.Empty, WrapContents = false };
        whichRow.Controls.Add(_which);
        var setupRow = new FlowLayoutPanel { AutoSize = true, Margin = Padding.Empty, WrapContents = false };
        setupRow.Controls.Add(_setup); setupRow.Controls.Add(_copyKey); _copyKey.Visible = false;
        foreach (var l in new[] { _web, _internet, _dbs, _users, _push, _version, _other, _mem, _bak }) l.MaximumSize = new Size(820, 0);
        Row("Helpdesk", whichRow);
        Row("Service", _svc);
        Row("SQL Server service", _sqlSvc);
        Row("Website", _web);
        Row("Address", _url);
        Row("Office network", _office);
        Row("Internet access", _internet);
        Row("Database", _dbs);
        Row("Users and tickets", _users);
        Row("Phone notifications", _push);
        Row("Version", _version);
        Row("Other instance", _other);
        Row("Memory", _mem);
        Row("System setup", setupRow);
        Row("Last backup", _bak);
        Row("Installed in", _where);
        box.Controls.Add(t);
        return box;
    }

    private Control BuildActions()
    {
        var f = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(10, 8, 10, 8), BackColor = Panel };
        f.Controls.AddRange([_start, _stop, _restart, _startSql, _open, _backup, _backups, _events, _settings]);
        return f;
    }

    private Control BuildTabs()
    {
        // ---- Install / Update
        var inst = new TabPage("Install / Update") { Padding = new Padding(14), BackColor = Color.White };
        var h = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true };
        var intro = Note("The SaveMor Partner Portal is its own system for SaveMor independent retailers, SPAR IT and the 24 x 7 retail-system vendor: " +
                         "its own Windows service, its own web address, its own users and sign-in, and its OWN database (SaveMor_Helpdesk; the test instance uses SaveMor_Helpdesk_Test). " +
                         "It backs up its database every day by itself.\n\n" +
                         "Choose Live or Test at the top, then click Install / Update. An update keeps the settings, the data and the keys; the helpdesk pauses for about a minute.\n\n" +
                         "Stores and the vendor reach it from the internet through Cloudflare Tunnel (Partner Portal guide, part H2) – never open the port on the office router. " +
                         "Phone notifications also need that https address.");
        intro.MaximumSize = new Size(840, 0);
        var portRow = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Margin = new Padding(0, 12, 0, 4) };
        portRow.Controls.Add(new Label { Text = "Helpdesk HTTP port", AutoSize = true, Margin = new Padding(3, 7, 12, 3), ForeColor = Ink });
        _port.Width = 80; portRow.Controls.Add(_port);
        var buttons = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Margin = new Padding(0, 10, 0, 0) };
        buttons.Controls.Add(_install);
        _installNote.MaximumSize = new Size(840, 0);
        h.Controls.AddRange([intro, portRow, buttons, _installNote]);
        inst.Controls.Add(h);

        // ---- Log
        _logTab.Controls.Add(_log);

        _tabs.TabPages.AddRange([inst, BuildAccessTab(), BuildUsersTab(), BuildBackupTab(), BuildDatabaseTab(), _logTab]);
        return _tabs;
    }

    public void SelectTab(int i) { if (i >= 0 && i < _tabs.TabCount) _tabs.SelectedIndex = i; }

    // ================================================================= behaviour

    private void WireEvents()
    {
        _which.SelectedIndexChanged += async (_, _) =>
        {
            if (_filling) return;
            _lastDbCheck = _lastVersionCheck = DateTime.MinValue;
            FillFromInstance();
            _userList.Items.Clear(); _userRows = [];
            if (_tabs.SelectedTab == _usersTab) await LoadUsersAsync();
            if (_tabs.SelectedTab == _bakTab) LoadBackups();
            await RefreshStatusAsync();
        };
        _start.Click += async (_, _) => await ServiceAction("start");
        _stop.Click += async (_, _) => await ServiceAction("stop");
        _restart.Click += async (_, _) => await ServiceAction("restart");
        _startSql.Click += async (_, _) => await StartSqlServer();
        _open.Click += (_, _) => OpenUrl(LocalUrl());
        _url.LinkClicked += (_, _) => OpenUrl(LocalUrl());
        _backup.Click += async (_, _) => await BackupNowAsync();
        _backups.Click += (_, _) => { Directory.CreateDirectory(Cur.BackupFolder); Process.Start("explorer.exe", Cur.BackupFolder); };
        _events.Click += async (_, _) => await RunPowerShell("Recent log entries",
            $"Get-WinEvent -FilterHashtable @{{LogName='Application';ProviderName='{Cur.Service}'}} -MaxEvents 30 -ErrorAction SilentlyContinue | " +
            "ForEach-Object { '{0:yyyy-MM-dd HH:mm:ss}  {1,-12} {2}' -f $_.TimeCreated, $_.LevelDisplayName, ($_.Message -replace '\\s+',' ') }; " +
            "if (-not $?) { 'No log entries yet.' }", confirm: null);
        _settings.Click += (_, _) => { if (File.Exists(Cur.SettingsFile)) Process.Start("notepad.exe", Cur.SettingsFile); };
        _copyKey.Click += (_, _) => { if (_setupKey != null) { Clipboard.SetText(_setupKey); _copyKey.Text = "Copied"; } };
        _install.Click += async (_, _) => await InstallAsync();
        WireDataEvents();
    }

    private void FillInstances()
    {
        var keep = Math.Max(_which.SelectedIndex, 0);
        _filling = true;
        _which.Items.Clear();
        _which.Items.Add("Live – " + (_inst.Live.Installed ? $"{_inst.Live.Service}, port {_inst.Live.Port}" : "not installed yet"));
        _which.Items.Add("Test – " + (_inst.Test.Installed ? $"{_inst.Test.Service}, port {_inst.Test.Port}" : "not installed"));
        _which.SelectedIndex = keep;
        _filling = false;
        FillFromInstance();
    }

    private void FillFromInstance()
    {
        var c = Cur;
        _port.Text = c.Port.ToString();
        _install.Text = c.Installed ? (c.Test ? "Update the test helpdesk" : "Update the helpdesk") : (c.Test ? "Install the test helpdesk" : "Install the helpdesk");
        _installNote.Text = _inst.PackageDir == null
            ? "Installation files not found. Run SaveMor-Helpdesk-Manager.exe from the helpdesk installation package (the 'publish' folder in 'SaveMor Helpdesk' on the development PC)."
            : c.Installed
                ? $"Updates {c.Service} in {c.Dir} with the files in {_inst.PackageDir}. Settings, data and keys are kept. The helpdesk pauses for about a minute."
                : $"Installs the service {c.Service}, creates its database {c.DefaultDatabase}, opens the firewall for port {c.Port} on the office network and starts it. Files: {_inst.PackageDir}";
        _installNote.ForeColor = _inst.PackageDir == null ? Red : Muted;
        UpdateEnabled();
    }

    private void UpdateEnabled()
    {
        bool installed = Cur.Installed;
        foreach (var b in new[] { _open, _backup, _events, _settings }) b.Enabled = installed && !_busy;
        if (_busy) _start.Enabled = _stop.Enabled = _restart.Enabled = _startSql.Enabled = false;
        _backups.Enabled = !_busy;
        _install.Enabled = _inst.PackageDir != null && !_busy;
        UpdateDataEnabled();
    }

    private string LocalUrl() => $"http://localhost:{Cur.Port}/";

    // ---------------------------------------------------------------- status

    private async Task RefreshStatusAsync()
    {
        if (_checking) return;
        _checking = true;
        try
        {
            var c = Cur;
            _where.Text = c.Dir ?? "Not installed on this computer";

            // service
            ServiceControllerStatus? st = ServiceStatus(c.Service);
            if (st == null) Set(_svc, $"Not installed ({c.Service}) – Install / Update tab", Muted);
            else Set(_svc, $"{st} ({c.Service})", st == ServiceControllerStatus.Running ? Green : st == ServiceControllerStatus.Stopped ? Red : Amber);
            if (!_busy) { _start.Enabled = st is ServiceControllerStatus.Stopped; _stop.Enabled = _restart.Enabled = st is ServiceControllerStatus.Running; }

            // SQL Server service
            var sqlInstance = c.SqlInstance ?? @".\SQLEXPRESS";
            var sqlName = HdInstallation.SqlServiceFor(sqlInstance);
            ServiceControllerStatus? sqlSt = sqlName == null ? null : ServiceStatus(sqlName);
            if (sqlName == null) Set(_sqlSvc, "On another server (" + sqlInstance + ")", Muted);
            else if (sqlSt == null) Set(_sqlSvc, $"Not found ({sqlName}) – check the SQL Server instance name", Red);
            else Set(_sqlSvc, $"{sqlSt} ({sqlName})" + (sqlSt == ServiceControllerStatus.Stopped ? " – click Start SQL Server" : ""), sqlSt == ServiceControllerStatus.Running ? Green : Red);
            if (!_busy) _startSql.Enabled = sqlSt is ServiceControllerStatus.Stopped;

            // website
            _url.Text = c.Installed ? LocalUrl() : "—";
            Set(_office, c.Installed ? (BestAddress() is { } lanAddr ? $"http://{lanAddr.Ip}:{c.Port}/  (phones and PCs on the same network; see Network access)" : "No active network connection") : "—", c.Installed ? Ink : Muted);
            if (st == ServiceControllerStatus.Running)
            {
                try
                {
                    var json = JsonNode.Parse(await _http.GetStringAsync($"http://localhost:{c.Port}/api/status"));
                    bool init = json?["initialized"]?.GetValue<bool>() ?? false;
                    var mode = json?["site"]?.GetValue<string>() ?? "";
                    Set(_web, "Responding" + (mode.Equals("Test", StringComparison.OrdinalIgnoreCase) ? " – TEST site (training data allowed, no messages to people)" : ""), Green);
                    _setupKey = !init && File.Exists(c.SetupKeyFile) ? File.ReadAllText(c.SetupKeyFile).Trim() : null;
                    if (init) Set(_setup, "Completed", Green);
                    else Set(_setup, _setupKey != null ? $"Waiting for first-time setup – setup key {_setupKey}" : "Waiting for first-time setup", Amber);
                    _copyKey.Visible = _setupKey != null;
                }
                catch (Exception e) { Set(_web, "Not responding (" + Short(e.Message) + ")", Red); Set(_setup, "Unknown", Muted); _copyKey.Visible = false; }
            }
            else { Set(_web, c.Installed ? "Stopped" : "—", Muted); Set(_setup, "—", Muted); _copyKey.Visible = false; }

            // internet access: Cloudflare Tunnel (the only supported way in from outside; also gives the https phones need)
            var cf = ServiceStatus("cloudflared");
            if (c.Test) Set(_internet, "See the Network access tab (permanent tunnel or temporary link)", Muted);
            else if (cf == null) Set(_internet, "Not set up – stores and the vendor cannot reach the helpdesk from the internet, and phones get no notifications (they need https). Set up Cloudflare Tunnel (guide part H2).", Amber);
            else Set(_internet, $"Cloudflare Tunnel service {cf}" + (cf == ServiceControllerStatus.Running ? " – stores reach the helpdesk through its https address" : " – start it (Services: cloudflared)"), cf == ServiceControllerStatus.Running ? Green : Red);

            // memory: the reason SQL Server stops answering on this kind of PC
            try
            {
                var ci = new Microsoft.VisualBasic.Devices.ComputerInfo();
                double free = ci.AvailablePhysicalMemory / 1024d / 1024 / 1024, total = ci.TotalPhysicalMemory / 1024d / 1024 / 1024;
                var text = $"{free:0.0} GB free of {total:0.0} GB" + (_sqlMemoryMb > 0 ? $" · SQL Server using {_sqlMemoryMb:N0} MB" : "");
                var low = free < 1.0 || (_sqlMemoryMb > 0 && _sqlMemoryMb < 200);
                Set(_mem, low ? text + " – LOW: close programs that are not needed (SQL Server may stop answering)" : text, low ? Red : free < 2 ? Amber : Green);
            }
            catch (Exception e) { Set(_mem, "Unknown (" + Short(e.Message) + ")", Muted); }

            // the other instance (test when live is chosen, and the other way round)
            var o = c.Test ? _inst.Live : _inst.Test;
            var ost = ServiceStatus(o.Service);
            Set(_other, o.Installed ? $"{(o.Test ? "Test" : "Live")} helpdesk: {ost?.ToString() ?? "not found"} – http://localhost:{o.Port}/" + (o.Database != null ? $" · database {o.Database}" : "") : $"{(o.Test ? "Test" : "Live")} helpdesk: not installed",
                !o.Installed ? Muted : ost == ServiceControllerStatus.Running ? Green : Amber);

            // version: installed program compared with the package (once a minute)
            if (DateTime.Now - _lastVersionCheck > TimeSpan.FromSeconds(60)) { _lastVersionCheck = DateTime.Now; Set(_version, VersionText(out var color), color); }

            // last backup
            if (c.Database == null) Set(_bak, "—", Muted);
            else if (HdInstallation.SqlServiceFor(c.SqlInstance) == null) Set(_bak, $"Database is on {c.SqlInstance} – backups are written on that server", Muted);
            else try
            {
                var newest = Directory.Exists(c.BackupFolder) ? new DirectoryInfo(c.BackupFolder).GetFiles(c.Database + "_*.bak").OrderByDescending(f => f.LastWriteTime).FirstOrDefault() : null;
                if (newest == null) Set(_bak, $"None yet in {c.BackupFolder} – the helpdesk makes one 5 minutes after it starts, then daily", Amber);
                else Set(_bak, $"{newest.LastWriteTime:yyyy-MM-dd HH:mm}  ({newest.Length / 1024 / 1024.0:0.0} MB)  {newest.Name}", DateTime.Now - newest.LastWriteTime > TimeSpan.FromHours(30) ? Amber : Green);
            }
            catch (Exception e) { Set(_bak, Short(e.Message), Red); }

            // database, users, tickets, phones (every 30 s, short time-outs: a struggling SQL Server must not freeze the window)
            if (DateTime.Now - _lastDbCheck > TimeSpan.FromSeconds(30)) { _lastDbCheck = DateTime.Now; await DatabaseStatusAsync(c); }
        }
        finally { _checking = false; }
    }

    private async Task DatabaseStatusAsync(HdInstallation.Instance c)
    {
        if (c.ConnectionString == null)
        {
            Set(_dbs, c.Installed ? "Unknown – the settings file could not be read (start the manager as administrator)" : "—", Muted);
            Set(_users, "—", Muted); Set(_push, "—", Muted); return;
        }
        try
        {
            string state;
            await using (var m = new SqlConnection(Cs(c.ConnectionString, 5, "master")))
            {
                await m.OpenAsync();
                await using var cmd = m.CreateCommand(); cmd.CommandTimeout = 8;
                cmd.CommandText = "SELECT CAST(physical_memory_in_use_kb/1024 AS INT) FROM sys.dm_os_process_memory";
                try { _sqlMemoryMb = Convert.ToInt32(await cmd.ExecuteScalarAsync()); } catch (SqlException) { _sqlMemoryMb = 0; }
                cmd.CommandText = "SELECT state_desc FROM sys.databases WHERE name=@n";
                cmd.Parameters.AddWithValue("@n", c.Database);
                state = (string?)await cmd.ExecuteScalarAsync() ?? "NOT FOUND";
                cmd.Parameters.Clear();
                cmd.CommandText = "SELECT CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(40))";
                var ver = (string?)await cmd.ExecuteScalarAsync();
                if (state != "ONLINE")
                {
                    Set(_dbs, $"{c.Database} is {state.Replace('_', ' ')} – open the Database tab and click Repair", Red);
                    Set(_users, "—", Muted); Set(_push, "—", Muted); return;
                }
                var shared = string.Equals(c.Database, _inst.CorporateDatabase, StringComparison.OrdinalIgnoreCase);
                Set(_dbs, shared
                    ? $"Online – but {c.Database} is the CORPORATE database. Give the helpdesk its own: Database tab > Move helpdesk to its own database"
                    : $"Online – {c.Database} on {c.SqlInstance} (SQL Server {ver}), the helpdesk's own database", shared ? Amber : Green);
            }
            await using var d = new SqlConnection(Cs(c.ConnectionString, 5));
            await d.OpenAsync();
            try
            {
                await using var cmd = d.CreateCommand(); cmd.CommandTimeout = 8;
                cmd.CommandText = """
                    SELECT (SELECT COUNT(*) FROM hd.Users WITH (NOLOCK) WHERE Status='ACTIVE'),
                           (SELECT COUNT(*) FROM hd.Users WITH (NOLOCK) WHERE Status='ACTIVE' AND Role='SPAR_ADMIN'),
                           (SELECT COUNT(*) FROM hd.Tickets WITH (NOLOCK) WHERE Status IN ('NEW','IN_PROGRESS','PENDING_CUSTOMER','PENDING_VENDOR','PENDING_APPROVAL')),
                           (SELECT COUNT(*) FROM hd.Tickets WITH (NOLOCK) WHERE CreatedAt >= CAST(SYSUTCDATETIME() AS DATE))
                    """;
                await using var r = await cmd.ExecuteReaderAsync(); await r.ReadAsync();
                Set(_users, $"{r.GetInt32(0)} active user(s), {r.GetInt32(1)} SPAR IT administrator(s) · {r.GetInt32(2)} open ticket(s), {r.GetInt32(3)} raised today", r.GetInt32(1) > 0 ? Green : Amber);
            }
            catch (SqlException) { Set(_users, "No helpdesk tables yet – they are created when the helpdesk starts the first time", Muted); }
            try
            {
                await using var cmd = d.CreateCommand(); cmd.CommandTimeout = 8;
                cmd.CommandText = "SELECT COUNT(*), COUNT(DISTINCT UserId) FROM hd.PushDevices WITH (NOLOCK); SELECT COUNT(*) FROM hd.PushQueue WITH (NOLOCK) WHERE SentAt IS NULL";
                await using var r = await cmd.ExecuteReaderAsync();
                await r.ReadAsync(); int dev = r.GetInt32(0), people = r.GetInt32(1);
                await r.NextResultAsync(); await r.ReadAsync(); int waiting = r.GetInt32(0);
                if (dev == 0) Set(_push, "No phone or browser has turned notifications on yet. People turn them on in the helpdesk (Profile > Notifications) – this needs the https address (Cloudflare Tunnel).", Amber);
                else Set(_push, $"{dev} phone(s)/browser(s) of {people} person(s) receive notifications" + (waiting > 0 ? $" · {waiting} waiting to be sent" : ""), waiting > 50 ? Amber : Green);
            }
            catch (SqlException) { Set(_push, "Not available in this version – update the helpdesk", Muted); }
        }
        catch (Exception e) when (e is SqlException or InvalidOperationException) { Set(_dbs, "Cannot connect – " + Short(e.Message), Red); Set(_users, "—", Muted); Set(_push, "—", Muted); }
    }

    private string VersionText(out Color color)
    {
        color = Muted;
        var c = Cur;
        if (!c.Installed) return "—";
        var installed = Path.Combine(c.Dir!, "Spar.Helpdesk.dll");
        if (!File.Exists(installed)) return "Unknown";
        var built = File.GetLastWriteTime(installed);
        var pkg = _inst.PackageDir == null ? null : Path.Combine(_inst.PackageDir, "helpdesk", "Spar.Helpdesk.dll");
        if (pkg == null || !File.Exists(pkg)) { color = Ink; return $"Installed build {built:yyyy-MM-dd HH:mm}"; }
        try
        {
            if (Hash(installed) == Hash(pkg)) { color = Green; return $"Up to date (build {built:yyyy-MM-dd HH:mm}, same as the package)"; }
            color = Amber;
            return $"Installed build {built:yyyy-MM-dd HH:mm} – the package has a newer one ({File.GetLastWriteTime(pkg):yyyy-MM-dd HH:mm}): click Update on the Install / Update tab";
        }
        catch (IOException) { return $"Installed build {built:yyyy-MM-dd HH:mm}"; }
    }
    private static string Hash(string file) { using var s = File.OpenRead(file); return Convert.ToHexString(SHA256.HashData(s)); }
    private static ServiceControllerStatus? ServiceStatus(string name)
    {
        try { using var sc = new ServiceController(name); return sc.Status; } catch (InvalidOperationException) { return null; }
    }

    // ---------------------------------------------------------------- actions

    private async Task ServiceAction(string what)
    {
        var svc = Cur.Service;
        if (what == "stop" && !Confirm($"Stop {svc}? Stores and the vendor cannot raise or follow tickets until it is started again.")) return;
        await Busy($"{svc}: {what}", async log =>
        {
            await Task.Run(() =>
            {
                using var sc = new ServiceController(svc);
                if (what is "stop" or "restart" && sc.Status != ServiceControllerStatus.Stopped)
                { log("Stopping…"); sc.Stop(); sc.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromMinutes(1)); }
                if (what is "start" or "restart")
                { log("Starting…"); sc.Start(); sc.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromMinutes(1)); }
            });
            WriteActivity($"Service {svc}: {what}");
            log("Done.");
        });
    }

    private async Task StartSqlServer()
    {
        var name = HdInstallation.SqlServiceFor(Cur.SqlInstance ?? @".\SQLEXPRESS");
        if (name == null) return;
        await Busy("Start SQL Server", async log =>
        {
            await Task.Run(() =>
            {
                using var sc = new ServiceController(name);
                log($"Starting {name} …");
                sc.Start();
                sc.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromMinutes(3));
                log("SQL Server is running.");
                try
                {
                    using var hd = new ServiceController(Cur.Service);
                    if (hd.Status == ServiceControllerStatus.Stopped) { log($"Starting {Cur.Service} …"); hd.Start(); hd.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromMinutes(2)); log("The helpdesk is running."); }
                }
                catch (InvalidOperationException) { /* helpdesk not installed yet */ }
            });
        });
        _lastDbCheck = DateTime.MinValue;
    }

    private async Task InstallAsync()
    {
        var c = Cur;
        if (_inst.PackageDir == null) return;
        if (!int.TryParse(_port.Text.Trim(), out var port) || port is < 1 or > 65535) { Warn("Enter a valid HTTP port, e.g. 8090."); return; }
        if (port == _inst.CorporatePort) { Warn($"Port {port} is used by the corporate system. Choose another port."); return; }
        var other = c.Test ? _inst.Live : _inst.Test;
        if (other.Installed && port == other.Port) { Warn($"Port {port} is used by the {(other.Test ? "test" : "live")} helpdesk. Choose another port."); return; }
        var q = $"{(c.Installed ? "Update" : "Install")} the SaveMor Partner Portal{(c.Test ? " TEST instance" : "")} on port {port}?\n\n" +
                (c.Installed ? "The helpdesk pauses for about a minute; settings, data and keys are kept." : $"It runs as its own service ({c.Service}) with its own database ({c.DefaultDatabase}).") +
                "\nThe corporate system is not changed.";
        if (!Confirm(q)) return;
        var cmd = $"& '{Path.Combine(_inst.PackageDir, "Install-Helpdesk.ps1").Replace("'", "''")}' -HttpPort {port}" + (c.Test ? " -Test" : "");
        var output = new StringBuilder();
        var ok = await RunPowerShell(c.Installed ? "Update the helpdesk" : "Install the helpdesk", cmd, confirm: null, null, output);
        _inst = HdInstallation.Detect();
        FillInstances();
        _lastDbCheck = _lastVersionCheck = DateTime.MinValue;
        await RefreshStatusAsync();
        if (!ok) { Warn("The helpdesk could not be installed. Read the Log tab – the message says what to fix – then click the button again."); return; }
        WriteActivity($"{(c.Installed ? "Updated" : "Installed")} {c.Service} on port {port}");
        var key = output.ToString().Split('\n').Select(l => l.Trim()).FirstOrDefault(l => l.StartsWith("First-time setup key:"));
        var msg = key != null ? $"Helpdesk installed.\n\n{key}\n\nOpen it now and create the first SPAR IT administrator?" : "Helpdesk updated. People should refresh the page (or reopen the app).\n\nOpen it now?";
        if (MessageBox.Show(this, msg, Text, MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes) OpenUrl($"http://localhost:{port}/");
    }

    // ---------------------------------------------------------------- helpers

    private async Task<bool> RunPowerShell(string title, string command, string? confirm, Dictionary<string, string>? env = null, StringBuilder? capture = null)
    {
        if (confirm != null && !Confirm(confirm)) return false;
        bool ok = false;
        await Busy(title, async log =>
        {
            var psi = new ProcessStartInfo("powershell.exe")
            {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
            };
            var full = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; " + command;
            foreach (var a in new[] { "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Convert.ToBase64String(Encoding.Unicode.GetBytes(full)) })
                psi.ArgumentList.Add(a);
            if (env != null) foreach (var (k, v) in env) psi.Environment[k] = v;
            using var p = new Process { StartInfo = psi, EnableRaisingEvents = true };
            p.OutputDataReceived += (_, e) => { if (e.Data != null) { capture?.AppendLine(e.Data); log(e.Data); } };
            p.ErrorDataReceived += (_, e) => { if (e.Data != null && !e.Data.StartsWith("#< CLIXML") && !e.Data.StartsWith("<Objs ")) log("ERROR: " + e.Data); };
            p.Start();
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            await p.WaitForExitAsync();
            ok = p.ExitCode == 0;
            log(ok ? "Finished successfully." : $"Stopped with an error (exit code {p.ExitCode}).");
        });
        return ok;
    }

    private async Task Busy(string title, Func<Action<string>, Task> work)
    {
        if (_busy) return;
        _busy = true;
        UpdateEnabled();
        UseWaitCursor = true;
        _tabs.SelectedTab = _logTab;
        void Log(string line)
        {
            if (IsDisposed) return;
            BeginInvoke(() => _log.AppendText($"[{DateTime.Now:HH:mm:ss}] {line}{Environment.NewLine}"));
        }
        Log("──── " + title + " ────");
        try { await work(Log); }
        catch (Exception e) { Log("ERROR: " + e.Message); Warn(e.Message); }
        finally
        {
            _busy = false;
            UseWaitCursor = false;
            UpdateEnabled();
            await RefreshStatusAsync();
        }
    }

    private void WriteActivity(string what)
    {
        try
        {
            var dir = Path.Combine(Cur.Dir ?? AppContext.BaseDirectory, "App_Data");
            Directory.CreateDirectory(dir);
            File.AppendAllText(Path.Combine(dir, "manager-activity.log"), $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  {Environment.UserDomainName}\\{Environment.UserName}  {what}{Environment.NewLine}");
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    private static string Cs(string cs, int timeout = 8, string? db = null)
    {
        var b = new SqlConnectionStringBuilder(cs) { ConnectTimeout = timeout };
        if (db != null) b.InitialCatalog = db;
        return b.ConnectionString;
    }
    private static void Set(Label l, string text, Color c) { l.Text = text; l.ForeColor = c; }
    private static string Short(string s) => s.Length > 140 ? s[..140] + "…" : s.Replace("\r", " ").Replace("\n", " ");
    private bool Confirm(string q) => MessageBox.Show(this, q, Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;
    private void Warn(string m) => MessageBox.Show(this, m, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
    private static void OpenUrl(string url) { try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { } }

    private static Label Val() => new() { AutoSize = true, Text = "…", Margin = new Padding(3, 4, 3, 4), Font = new Font("Segoe UI Semibold", 9.5f) };
    private static Label Note(string t) => new() { Text = t, AutoSize = true, ForeColor = Muted, Margin = new Padding(0, 8, 0, 0) };
    private static TextBox Input(string v) => new() { Text = v, Font = new Font("Segoe UI", 10f) };
    private static Button ActionButton(string t) => new()
    {
        Text = t, AutoSize = true, Height = 32, Padding = new Padding(8, 0, 8, 0), Margin = new Padding(0, 0, 6, 6),
        FlatStyle = FlatStyle.System,
    };
    private static Button SmallButton(string t) => new() { Text = t, AutoSize = true, Height = 28, Margin = new Padding(6, 2, 0, 0), FlatStyle = FlatStyle.System };
    private static Button BigButton(string t) => new()
    {
        Text = t, AutoSize = true, MinimumSize = new Size(220, 40), Font = new Font("Segoe UI Semibold", 10.5f),
        BackColor = BrandDark, ForeColor = Color.White, FlatStyle = FlatStyle.Flat, FlatAppearance = { BorderColor = Color.FromArgb(120, 10, 20) }, Margin = new Padding(0, 0, 10, 0),
        Cursor = Cursors.Hand,
    };
}
