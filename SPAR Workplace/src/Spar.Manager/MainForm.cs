using System.Diagnostics;
using System.ServiceProcess;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;

namespace Spar.Manager;

/// <summary>SPAR Server Manager – install, update, run and back up the SPAR Workplace server without typing commands.</summary>
public sealed partial class MainForm : Form
{
    private static readonly Color Green = Color.FromArgb(0, 132, 62), GreenDark = Color.FromArgb(0, 107, 50), Red = Color.FromArgb(228, 37, 58),
        Amber = Color.FromArgb(176, 106, 0), Ink = Color.FromArgb(30, 36, 33), Muted = Color.FromArgb(90, 101, 96), Panel = Color.FromArgb(247, 249, 248);

    private Installation _inst = Installation.Detect();
    /// <summary>The site chosen at the top: the live system or the test site.</summary>
    private Installation.Site Cur => _which.SelectedIndex == 1 ? _inst.Test : _inst.Live;
    private readonly ComboBox _which = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 360, Font = new Font("Segoe UI", 10f), Margin = new Padding(0, 3, 16, 6) };
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(3) };
    private readonly System.Windows.Forms.Timer _timer = new() { Interval = 4000 };
    private bool _busy, _checking, _filling;
    private DateTime _lastDbCheck = DateTime.MinValue;

    // status
    private readonly Label _net = Val();
    private DateTime _lastNetCheck = DateTime.MinValue;
    private bool _netPublic;
    private readonly Label _svc = Val(), _sqlSvc = Val(), _web = Val(), _dbs = Val(), _setup = Val(), _bak = Val(), _where = Val();
    private readonly LinkLabel _url = new() { AutoSize = true, Font = new Font("Segoe UI", 9.5f), Margin = new Padding(3, 4, 3, 4) };
    private readonly Button _copyKey = SmallButton("Copy key");
    private string? _setupKey;

    // actions
    private readonly Button _start = ActionButton("Start"), _stop = ActionButton("Stop"), _restart = ActionButton("Restart"),
        _open = ActionButton("Open website"), _backup = ActionButton("Back up now"), _backups = ActionButton("Backups folder"),
        _events = ActionButton("Recent log entries"), _settings = ActionButton("Settings file"), _startSql = ActionButton("Start SQL Server"), _allowNet = ActionButton("Allow other PCs");

    // install / update
    private readonly TextBox _dir = Input(@"C:\SPAR\Lifecycle"), _sql = Input(@".\SQLEXPRESS"), _db = Input("SPAR_Lifecycle"),
        _host = Input(Environment.MachineName), _http80 = Input("80"), _https443 = Input("443"), _pfx = Input(""),
        _pfxPw = Input(""), _bakDir = Input(@"C:\SPAR\Backups");
    private readonly ComboBox _auth = new() { DropDownStyle = ComboBoxStyle.DropDownList, Font = new Font("Segoe UI", 10f) };
    private readonly TextBox _sqlUser = Input(""), _sqlPw = Input(""), _sqlAdmin = Input(""), _sqlAdminPw = Input("");
    private readonly CheckBox _reset = new() { Text = "Rewrite settings (use when changing ports or adding/renewing the certificate)", AutoSize = true, Font = new Font("Segoe UI", 9f) };
    private readonly Button _install = BigButton("Install / Update");
    private readonly Button _testInstall = BigButton("Install / update the test site");
    private readonly TextBox _testPort = Input("8080");
    private readonly CheckBox _testCopy = new() { Text = "Copy the live data into the test site (replaces the current test data; the live data is only read)", AutoSize = true, Margin = new Padding(3, 6, 3, 3) };
    private readonly Label _installNote = Note(""), _testNote = Note("");
    private Control[] _liveParts = [];
    private Control _testPanel = null!;

    // new version
    private readonly TextBox _html = Input("");
    private readonly Button _pickHtml = SmallButton("Choose file…"), _build = BigButton("Build update package"), _openPkg = SmallButton("Open package folder");
    private readonly Label _devNote = Note("");

    // log
    private readonly TabControl _tabs = new() { Dock = DockStyle.Fill, Font = new Font("Segoe UI", 9.5f), Padding = new Point(14, 5) };
    private readonly TabPage _logTab = new("Log");
    private TabPage _usersTab = null!;
    private readonly TextBox _log = new()
    {
        Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Both, WordWrap = false, Dock = DockStyle.Fill,
        BackColor = Color.FromArgb(15, 26, 20), ForeColor = Color.FromArgb(220, 235, 226), Font = new Font("Consolas", 9.5f), BorderStyle = BorderStyle.None,
    };

    public MainForm()
    {
        Text = "SPAR Workplace Server Manager";
        Icon = new Icon(typeof(MainForm).Assembly.GetManifestResourceStream("Spar.Manager.spar.ico")!);
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(900, 700);
        Size = new Size(1180, 960);
        BackColor = Color.White;
        Font = new Font("Segoe UI", 9.5f);
        AutoScaleMode = AutoScaleMode.Dpi;

        Controls.Add(BuildTabs());
        Controls.Add(BuildActions());
        Controls.Add(BuildStatus());
        Controls.Add(BuildHeader());

        WireEvents();
        FillFromInstallation();
        _timer.Tick += async (_, _) => await RefreshStatusAsync();
        Shown += async (_, _) => { await RefreshStatusAsync(); _timer.Start(); };
        FormClosing += (_, e) => { if (_busy && MessageBox.Show(this, "A task is still running. Close anyway?", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.No) e.Cancel = true; };
    }

    // ================================================================= layout

    private Control BuildHeader()
    {
        var p = new Panel { Dock = DockStyle.Top, Height = 86, BackColor = Green };
        var bar = new Panel { Dock = DockStyle.Bottom, Height = 5, BackColor = Red };
        var plate = new Panel { BackColor = Color.White, Location = new Point(14, 14), Size = new Size(190, 54), Padding = new Padding(10, 9, 10, 9) };
        plate.Controls.Add(new PictureBox { Image = Image.FromStream(typeof(MainForm).Assembly.GetManifestResourceStream("Spar.Manager.spar-logo.png")!), SizeMode = PictureBoxSizeMode.Zoom, Dock = DockStyle.Fill });
        var t = new Label { Text = "SPAR Workplace Server Manager", ForeColor = Color.White, Font = new Font("Segoe UI Semibold", 16f), AutoSize = true, Location = new Point(220, 10) };
        var s = new Label { Text = "SPAR Workplace (corporate system) – status, users, backups, install and update", ForeColor = Color.FromArgb(230, 244, 236), Font = new Font("Segoe UI", 9.5f), AutoSize = true, Location = new Point(222, 52) };
        p.Height = 88;
        p.Controls.AddRange([plate, t, s, bar]);
        return p;
    }

    private Control BuildStatus()
    {
        var box = new GroupBox { Text = "Status", Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(12, 6, 12, 8), Font = new Font("Segoe UI Semibold", 9.5f), ForeColor = Ink };
        var t = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 2, Font = new Font("Segoe UI", 9.5f) };
        t.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 160));
        t.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        void Row(string name, Control value)
        {
            t.Controls.Add(new Label { Text = name, ForeColor = Muted, AutoSize = true, Margin = new Padding(3, 4, 3, 4) });
            t.Controls.Add(value);
        }
        var setupRow = new FlowLayoutPanel { AutoSize = true, Margin = Padding.Empty, WrapContents = false };
        setupRow.Controls.Add(_setup); setupRow.Controls.Add(_copyKey); _copyKey.Visible = false;
        var whichRow = new FlowLayoutPanel { AutoSize = true, Margin = Padding.Empty, WrapContents = false };
        whichRow.Controls.Add(_which);
        Row("Site", whichRow);
        Row("Service", _svc);
        Row("SQL Server service", _sqlSvc);
        Row("Website", _web);
        Row("Address", _url);
        _net.MaximumSize = new Size(820, 0);
        Row("Other PCs", _net);
        _dbs.MaximumSize = _users.MaximumSize = _version.MaximumSize = _testLine.MaximumSize = _mem.MaximumSize = _bak.MaximumSize = new Size(840, 0);
        Row("Database", _dbs);
        Row("Users", _users);
        Row("Version", _version);
        Row("Other site", _testLine);
        Row("Memory", _mem);
        Row("System setup", setupRow);
        Row("Last SQL backup", _bak);
        Row("Installed in", _where);
        box.Controls.Add(t);
        return box;
    }

    private Control BuildActions()
    {
        var f = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(10, 8, 10, 8), BackColor = Panel };
        f.Controls.AddRange([_start, _stop, _restart, _startSql, _allowNet, _open, _backup, _backups, _events, _settings]);
        return f;
    }

    private Control BuildTabs()
    {
        // ---- Install / Update
        var inst = new TabPage("Install / Update") { Padding = new Padding(14), BackColor = Color.White, AutoScroll = true };
        var g = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 3 };
        g.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 190));
        g.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        g.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 110));
        void F(string label, Control c, Control? extra = null, string? help = null)
        {
            g.Controls.Add(new Label { Text = label, AutoSize = true, Margin = new Padding(3, 7, 3, 3), ForeColor = Ink });
            var cell = new Panel { Dock = DockStyle.Fill, Height = help == null ? 30 : 48, Margin = new Padding(3, 2, 3, 2) };
            c.Dock = DockStyle.Top; cell.Controls.Add(c);
            if (help != null) cell.Controls.Add(new Label { Text = help, Dock = DockStyle.Bottom, ForeColor = Muted, Font = new Font("Segoe UI", 8.5f), Height = 18 });
            g.Controls.Add(cell);
            g.Controls.Add(extra ?? new Label());
        }
        _pfxPw.UseSystemPasswordChar = true;
        var browseDir = SmallButton("Browse…"); browseDir.Click += (_, _) => PickFolder(_dir);
        var browsePfx = SmallButton("Browse…"); browsePfx.Click += (_, _) => PickFile(_pfx, "Certificate (*.pfx)|*.pfx");
        var browseBak = SmallButton("Browse…"); browseBak.Click += (_, _) => PickFolder(_bakDir);
        F("Install folder", _dir, browseDir);
        F("SQL Server instance", _sql, null, @"Usually .\SQLEXPRESS – use . for a default instance (SQL Server 2019 or 2022)");
        F("Database name", _db);
        _auth.Items.AddRange(["Windows sign-in – SQL Server on this computer", "SQL login (user name and password) – e.g. SQL Server on another computer"]);
        _auth.SelectedIndex = 0;
        _sqlPw.UseSystemPasswordChar = _sqlAdminPw.UseSystemPasswordChar = true;
        F("SQL sign-in", _auth, null, "Windows sign-in works only when SQL Server is on this computer");
        F("SQL login name", _sqlUser, null, "e.g. spar_app – the installer creates it if it does not exist yet");
        F("SQL login password", _sqlPw, null, "At least 8 characters. Kept only in the protected settings file on this server");
        F("SQL admin login (optional)", _sqlAdmin, null, "Only to create the database and login, e.g. sa. Leave empty to use your Windows account");
        F("SQL admin password", _sqlAdminPw);
        F("Website name", _host, null, "The DNS name staff will use, e.g. elm.spar.lk (must match the certificate)");
        F("HTTP port", _http80, null, "80, or e.g. 8080 if IIS already uses port 80");
        F("HTTPS port", _https443);
        F("Certificate (.pfx)", _pfx, browsePfx, "Leave empty for a pilot without HTTPS");
        F("Certificate password", _pfxPw);
        F("Backup folder", _bakDir, browseBak);
        g.Controls.Add(new Label()); g.Controls.Add(_reset); g.Controls.Add(new Label());
        var bottom = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, Padding = new Padding(190, 10, 0, 0), FlowDirection = FlowDirection.TopDown, WrapContents = false };
        _installNote.MaximumSize = new Size(620, 0);
        bottom.Controls.Add(_install); bottom.Controls.Add(_installNote);
        _liveParts = [g, bottom];

        // test site (shown when "Test" is chosen at the top)
        var t = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, FlowDirection = FlowDirection.TopDown, WrapContents = false };
        var tIntro = Note("The test site is a separate copy of the system for training and trying things out – its own service (SparLifecycleTest), " +
                          "its own database (SPAR_Lifecycle_Test) and its own address. Everything is allowed there: reset to sample data, clear data, import. " +
                          "It shows a red TEST SITE banner and sends no e-mail, SMS or WhatsApp to people.\n\n" +
                          "The live site never allows reset, clear or import, so live data cannot be wiped by mistake.");
        tIntro.MaximumSize = new Size(820, 0);
        var portRow = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Margin = new Padding(0, 12, 0, 4) };
        portRow.Controls.Add(new Label { Text = "Test site HTTP port", AutoSize = true, Margin = new Padding(3, 7, 12, 3), ForeColor = Ink });
        _testPort.Width = 80; portRow.Controls.Add(_testPort);
        var tButtons = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Margin = new Padding(0, 8, 0, 0) };
        tButtons.Controls.Add(_testInstall);
        _testNote.MaximumSize = new Size(820, 0);
        t.Controls.AddRange([tIntro, portRow, _testCopy, tButtons, _testNote]);
        _testPanel = t;
        inst.Controls.Add(_testPanel); inst.Controls.Add(bottom); inst.Controls.Add(g);

        // ---- New version
        var dev = new TabPage("New version (developer PC)") { Padding = new Padding(14), BackColor = Color.White };
        var d = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true };
        var intro = Note("When the designers send a new version of the prototype HTML file, choose it here and click Build. " +
                         "The file is connected to the server, the server's permission rules are refreshed and a new installation package is made in the 'publish' folder. " +
                         "Then install it with Install / Update (on this PC) or copy the publish folder to the server and run SPAR-Manager.exe there.");
        intro.MaximumSize = new Size(820, 0);
        var pick = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Margin = new Padding(0, 10, 0, 6) };
        _html.Width = 600; _html.ReadOnly = true; pick.Controls.Add(_html); pick.Controls.Add(_pickHtml);
        var buttons = new FlowLayoutPanel { AutoSize = true, WrapContents = false };
        buttons.Controls.Add(_build); buttons.Controls.Add(_openPkg);
        _devNote.MaximumSize = new Size(820, 0);
        d.Controls.AddRange([intro, pick, buttons, _devNote]);
        dev.Controls.Add(d);

        // ---- Log
        _logTab.Controls.Add(_log);

        _usersTab = BuildUsersTab();
        _tabs.TabPages.AddRange([inst, BuildAccessTab(), _usersTab, BuildBackupTab(), BuildHealthTab(), dev, _logTab]);
        return _tabs;
    }

    public void SelectTab(int i) { if (i >= 0 && i < _tabs.TabCount) _tabs.SelectedIndex = i; }

    // ================================================================= behaviour

    private void WireEvents()
    {
        _which.SelectedIndexChanged += async (_, _) =>
        {
            if (_filling) return;
            _lastDbCheck = _lastExtraCheck = _lastVersionCheck = _lastNetCheck = DateTime.MinValue;
            FillFromInstallation();
            _userList.Items.Clear();
            if (_tabs.SelectedTab == _usersTab) await LoadUsersAsync();
            if (_tabs.SelectedTab == _bakTab) LoadBackups();
            await RefreshStatusAsync();
        };
        _start.Click += async (_, _) => await ServiceAction("start");
        _startSql.Click += async (_, _) => await StartSqlServer();
        _allowNet.Click += async (_, _) => await AllowOtherPcs();
        _stop.Click += async (_, _) => await ServiceAction("stop");
        _restart.Click += async (_, _) => await ServiceAction("restart");
        _open.Click += (_, _) => OpenUrl(WebsiteUrl());
        _url.LinkClicked += (_, _) => OpenUrl(WebsiteUrl());
        _backup.Click += async (_, _) => await BackupNow();
        _backups.Click += (_, _) => { Directory.CreateDirectory(Cur.BackupFolder); Process.Start("explorer.exe", Cur.BackupFolder); };
        _events.Click += async (_, _) => await RunPowerShell("Recent log entries",
            $"Get-WinEvent -FilterHashtable @{{LogName='Application';ProviderName='{Cur.Service}'}} -MaxEvents 30 -ErrorAction SilentlyContinue | " +
            "ForEach-Object { '{0:yyyy-MM-dd HH:mm:ss}  {1,-12} {2}' -f $_.TimeCreated, $_.LevelDisplayName, ($_.Message -replace '\\s+',' ') }; " +
            "if (-not $?) { 'No log entries yet.' }", confirm: null);
        _settings.Click += (_, _) => { if (File.Exists(Cur.SettingsFile)) Process.Start("notepad.exe", Cur.SettingsFile); };
        _copyKey.Click += (_, _) => { if (_setupKey != null) { Clipboard.SetText(_setupKey); _copyKey.Text = "Copied"; } };
        _install.Click += async (_, _) => await Install();
        _testInstall.Click += async (_, _) => await InstallTestSite();
        _pickHtml.Click += (_, _) => PickFile(_html, "SPAR prototype (*.html)|*.html", Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads"));
        _build.Click += async (_, _) => await BuildPackage();
        _openPkg.Click += (_, _) => { if (_inst.DevRoot != null && Directory.Exists(Path.Combine(_inst.DevRoot, "publish"))) Process.Start("explorer.exe", Path.Combine(_inst.DevRoot, "publish")); };
        _auth.SelectedIndexChanged += (_, _) => UpdateSqlFields();
        // a SQL Server on another computer can only be reached with a SQL login
        _sql.Leave += (_, _) => { if (Installation.SqlServiceFor(_sql.Text) == null && _auth.SelectedIndex == 0) _auth.SelectedIndex = 1; };
        UpdateSqlFields();
        WireAdminEvents();
    }

    private bool SqlLogin => _auth.SelectedIndex == 1;
    private void UpdateSqlFields()
    {
        foreach (var t in new[] { _sqlUser, _sqlPw, _sqlAdmin, _sqlAdminPw }) t.Enabled = SqlLogin;
    }

    private void FillSites()
    {
        var keep = Math.Max(_which.SelectedIndex, 0);
        _filling = true;
        _which.Items.Clear();
        _which.Items.Add("Live – " + (_inst.IsInstalled ? $"{Installation.ServiceName}, port {_inst.HttpPort}" : "not installed yet"));
        _which.Items.Add("Test site – " + (_inst.Test.Installed ? $"{_inst.Test.Service}, port {_inst.Test.HttpPort}" : "not installed"));
        _which.SelectedIndex = keep;
        _filling = false;
    }

    private void FillFromInstallation()
    {
        if (_which.Items.Count == 0) FillSites();
        // the Install / Update tab shows the live form or the test-site form
        foreach (var c in _liveParts) c.Visible = !Cur.Test;
        _testPanel.Visible = Cur.Test;
        if (_inst.Test.Installed) _testPort.Text = _inst.Test.HttpPort.ToString();
        _testInstall.Text = _inst.Test.Installed ? "Update the test site" : "Install the test site";
        _testNote.Text = _inst.PackageDir == null ? "Installation files not found. Run SPAR-Manager.exe from the installation package." :
            _inst.Test.Installed ? $"Updates {_inst.Test.Service} in {_inst.Test.Dir} with the files in {_inst.PackageDir}. The test data is kept unless you tick the copy box." :
            $"Installs the test site next to the live system. Files: {_inst.PackageDir}";
        _testNote.ForeColor = _inst.PackageDir == null ? Red : Muted;
        if (_inst.IsInstalled)
        {
            _dir.Text = _inst.InstallDir!;
            if (_inst.SqlInstance is { Length: > 0 } s) _sql.Text = s;
            if (_inst.Database is { Length: > 0 } db) _db.Text = db;
            if (_inst.SqlUser is { Length: > 0 } u) { _auth.SelectedIndex = 1; _sqlUser.Text = u; } else _auth.SelectedIndex = 0;
            _http80.Text = _inst.HttpPort.ToString();
            if (_inst.HttpsPort is int hp) _https443.Text = hp.ToString();
            _bakDir.Text = _inst.BackupFolder;
        }
        _install.Text = _inst.IsInstalled ? "Update" : "Install";
        FillSystems();
        _installNote.Text = _inst.PackageDir == null
            ? "Installation files not found. Run SPAR-Manager.exe from the installation package (the 'publish' folder made on the development PC)."
            : (_inst.IsInstalled
                ? "Updates the installed system with the files in " + _inst.PackageDir + ". Settings, data and certificate are kept. The website pauses for about a minute."
                : "Installs the service, creates the database, opens the firewall and starts the website. Files: " + _inst.PackageDir);
        _installNote.ForeColor = _inst.PackageDir == null ? Red : Muted;

        _devNote.Text = _inst.DevRoot == null
            ? "This tab works on the development PC only (the SPAR project folder with 'tools' and 'src')."
            : _inst.RunningFromPublish
                ? "You started the copy inside the 'publish' folder, which is rebuilt by this step. Close it and start SPAR-Manager.exe in " + _inst.DevRoot + " instead."
                : "Development folder: " + _inst.DevRoot;
        _devNote.ForeColor = _inst.DevRoot == null || _inst.RunningFromPublish ? Red : Muted;
        UpdateEnabled();
    }

    private void UpdateEnabled()
    {
        bool installed = Cur.Installed;
        foreach (var b in new[] { _start, _stop, _restart, _open, _backup, _events, _settings }) b.Enabled = installed && !_busy;
        _backups.Enabled = !_busy;
        if (_busy) _startSql.Enabled = _allowNet.Enabled = false;
        else _allowNet.Enabled = installed && _netPublic;
        _install.Enabled = _testInstall.Enabled = _inst.PackageDir != null && !_busy;
        bool dev = _inst.DevRoot != null && !_inst.RunningFromPublish;
        _pickHtml.Enabled = _build.Enabled = dev && !_busy;
        _openPkg.Enabled = _inst.DevRoot != null;
    }

    private string WebsiteUrl()
    {
        var c = Cur;
        if (c.HttpsPort is int hp)
            return $"https://{_host.Text.Trim()}{(hp == 443 ? "" : ":" + hp)}/";
        return $"http://localhost{(c.HttpPort == 80 ? "" : ":" + c.HttpPort)}/";
    }

    // ---------------------------------------------------------------- status

    private async Task RefreshStatusAsync()
    {
        if (_checking) return;
        _checking = true;
        try
        {
            var site = Cur;
            _where.Text = site.Dir ?? (site.Test ? "The test site is not installed – Install / Update tab" : "Not installed on this computer");

            // service
            ServiceControllerStatus? st = null;
            try { using var sc = new ServiceController(site.Service); st = sc.Status; } catch (InvalidOperationException) { }
            if (st == null) Set(_svc, $"Not installed ({site.Service})", Muted);
            else Set(_svc, $"{st} ({site.Service})", st == ServiceControllerStatus.Running ? Green : st == ServiceControllerStatus.Stopped ? Red : Amber);
            if (!_busy) { _start.Enabled = st is ServiceControllerStatus.Stopped; _stop.Enabled = _restart.Enabled = st is ServiceControllerStatus.Running; }

            // SQL Server service (when the database is on this computer)
            var sqlInstance = site.SqlInstance ?? _inst.SqlInstance ?? _sql.Text;
            var sqlName = Installation.SqlServiceFor(sqlInstance);
            ServiceControllerStatus? sqlSt = null;
            if (sqlName != null) { try { using var sq = new ServiceController(sqlName); sqlSt = sq.Status; } catch (InvalidOperationException) { } }
            if (sqlName == null) Set(_sqlSvc, "On another server (" + sqlInstance + ")", Muted);
            else if (sqlSt == null) Set(_sqlSvc, $"Not found ({sqlName}) – check the SQL Server instance name", Red);
            else Set(_sqlSvc, $"{sqlSt} ({sqlName})" + (sqlSt == ServiceControllerStatus.Stopped ? " – click Start SQL Server" : ""), sqlSt == ServiceControllerStatus.Running ? Green : Red);
            if (!_busy) _startSql.Enabled = sqlSt is ServiceControllerStatus.Stopped;

            // website
            _url.Text = site.Installed ? WebsiteUrl() : "—";
            if (st == ServiceControllerStatus.Running)
            {
                try
                {
                    var json = JsonNode.Parse(await _http.GetStringAsync($"http://localhost:{site.HttpPort}/api/status"));
                    var mode = json?["site"]?.GetValue<string>() ?? "";
                    Set(_web, "Responding" + (mode.Equals("Test", StringComparison.OrdinalIgnoreCase) ? " – TEST site (red banner, no messages to people)" : ""), Green);
                    bool init = json?["initialized"]?.GetValue<bool>() ?? false;
                    _setupKey = !init && File.Exists(site.SetupKeyFile) ? File.ReadAllText(site.SetupKeyFile).Trim() : null;
                    if (init) Set(_setup, "Completed", Green);
                    else Set(_setup, _setupKey != null ? $"Waiting for first-time setup – setup key {_setupKey}" : "Waiting for first-time setup", Amber);
                    _copyKey.Visible = _setupKey != null;
                }
                catch (Exception e) { Set(_web, "Not responding (" + Short(e.Message) + ")", Red); Set(_setup, "Unknown", Muted); _copyKey.Visible = false; }
            }
            else { Set(_web, site.Installed ? "Stopped" : "—", Muted); Set(_setup, "—", Muted); _copyKey.Visible = false; }

            // database (every 30 s – a stuck SQL Server can take seconds to answer)
            if (site.ConnectionString != null && DateTime.Now - _lastDbCheck > TimeSpan.FromSeconds(30))
            {
                _lastDbCheck = DateTime.Now;
                Set(_dbs, "Checking…", Muted);
                var cs = new SqlConnectionStringBuilder(site.ConnectionString) { ConnectTimeout = 5 }.ConnectionString;
                try
                {
                    await using var c = new SqlConnection(cs);
                    await c.OpenAsync();
                    await using var cmd = c.CreateCommand();
                    cmd.CommandText = "SELECT CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(40)), CAST(SERVERPROPERTY('Edition') AS nvarchar(100))";
                    await using var r = await cmd.ExecuteReaderAsync();
                    await r.ReadAsync();
                    Set(_dbs, $"Online – {site.Database} on {site.SqlInstance} (SQL Server {r.GetString(0)}, {r.GetString(1)})", Green);
                }
                catch (Exception e) { Set(_dbs, "Cannot connect – " + Short(e.Message), Red); }
            }
            else if (site.ConnectionString == null) Set(_dbs, site.Installed ? "Unknown – the settings file could not be read (start SPAR Manager as administrator)" : "—", Muted);

            // network access from other PCs (every 60 s)
            if (DateTime.Now - _lastNetCheck > TimeSpan.FromSeconds(60)) { _lastNetCheck = DateTime.Now; await CheckNetworkAsync(); }

            // backups of this site's database
            if (!site.Installed) Set(_bak, "—", Muted);
            else if (site.ConnectionString == null) Set(_bak, "Unknown – the settings file could not be read", Muted);
            else if (!site.SqlIsLocal) Set(_bak, $"Database is on {site.SqlInstance} – .bak backups are made on that server (in-app backups still run daily)", Muted);
            else try
            {
                var newest = Directory.Exists(site.BackupFolder) ? new DirectoryInfo(site.BackupFolder).GetFiles(site.Database + "_*.bak").OrderByDescending(f => f.LastWriteTime).FirstOrDefault() : null;
                if (newest == null) Set(_bak, $"None yet for {site.Database} in {site.BackupFolder}", site.Test ? Muted : Amber);
                else Set(_bak, $"{newest.LastWriteTime:yyyy-MM-dd HH:mm}  ({newest.Length / 1024 / 1024.0:0.0} MB)  {newest.Name}", DateTime.Now - newest.LastWriteTime > TimeSpan.FromHours(30) && !site.Test ? Amber : Green);
            }
            catch (Exception e) { Set(_bak, Short(e.Message), Red); }
            await RefreshExtraStatusAsync();
        }
        finally { _checking = false; }
    }
    // ---------------------------------------------------------------- actions

    private async Task ServiceAction(string what)
    {
        var svc = Cur.Service;
        if (what == "stop" && !Confirm(Cur.Test ? "Stop the test site?" : "Stop the SPAR Workplace service? Nobody can use the system until it is started again.")) return;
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
            log("Done.");
        });
    }

    /// <summary>Works out how other PCs reach this one, and what is in the way (phone tethering, a "Public" network).</summary>
    private async Task CheckNetworkAsync()
    {
        const string ps = "$p=@(Get-NetConnectionProfile | Select-Object InterfaceAlias,@{n='Category';e={[string]$_.NetworkCategory}});" +
            "$a=@(Get-NetAdapter | Where-Object Status -eq 'Up' | Select-Object Name,InterfaceDescription);" +
            "$i=@(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.AddressState -eq 'Preferred' -and $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object InterfaceAlias,IPAddress);" +
            "@{profiles=$p;adapters=$a;ips=$i} | ConvertTo-Json -Depth 4 -Compress";
        string json;
        try
        {
            var psi = new ProcessStartInfo("powershell.exe") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true };
            foreach (var a in new[] { "-NoProfile", "-NonInteractive", "-EncodedCommand", Convert.ToBase64String(Encoding.Unicode.GetBytes(ps)) }) psi.ArgumentList.Add(a);
            using var p = Process.Start(psi)!;
            json = await p.StandardOutput.ReadToEndAsync();
            await p.WaitForExitAsync();
        }
        catch (Exception e) { Set(_net, "Could not check the network: " + Short(e.Message), Muted); return; }

        static List<JsonNode> Items(JsonNode? n)
        {
            if (n is JsonArray a) return a.Where(x => x != null).Select(x => x!).ToList();
            return n == null ? new List<JsonNode>() : new List<JsonNode> { n };
        }
        JsonNode? root;
        try { root = JsonNode.Parse(json); } catch (System.Text.Json.JsonException) { Set(_net, "Could not check the network.", Muted); return; }
        var adapters = Items(root?["adapters"]);
        var ips = Items(root?["ips"]).Select(x => (Alias: x["InterfaceAlias"]?.GetValue<string>() ?? "", Ip: x["IPAddress"]?.GetValue<string>() ?? "")).ToList();
        var profiles = Items(root?["profiles"]).Select(x => (Alias: x["InterfaceAlias"]?.GetValue<string>() ?? "", Cat: x["Category"]?.GetValue<string>() ?? "")).ToList();
        var tether = adapters.Where(a => (a["InterfaceDescription"]?.GetValue<string>() ?? "").Contains("Remote NDIS", StringComparison.OrdinalIgnoreCase)).Select(a => a["Name"]?.GetValue<string>() ?? "").ToList();
        var lan = ips.Where(i => !tether.Contains(i.Alias)).ToList();
        var port = Cur.HttpPort == 80 ? "" : ":" + Cur.HttpPort;
        _netPublic = profiles.Any(p => p.Cat == "Public" && lan.Any(i => i.Alias == p.Alias));

        if (lan.Count == 0 && tether.Count > 0)
            Set(_net, "Not reachable – this PC is connected only through a phone (USB tethering). Connect it to the office network (cable or office Wi-Fi).", Red);
        else if (lan.Count == 0)
            Set(_net, "Not reachable – this PC is not connected to a network.", Red);
        else if (_netPublic)
            Set(_net, $"Blocked by Windows Firewall – the network is set to 'Public'. On the company network click 'Allow other PCs'. Address: http://{lan[0].Ip}{port}/", Amber);
        else
            Set(_net, "Open from other PCs: " + string.Join("   or   ", lan.Select(i => $"http://{i.Ip}{port}/")) + (tether.Count > 0 ? "   (not through the phone connection)" : ""), Green);
        if (!_busy) _allowNet.Enabled = Cur.Installed && _netPublic;
    }

    private async Task AllowOtherPcs()
    {
        if (!Confirm("Set this network to 'Private' so other PCs on it can open the system?\n\nOnly do this when the PC is on the company network – never on public Wi-Fi or a phone hotspot.")) return;
        await RunPowerShell("Allow other PCs",
            "Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -eq 'Public' } | ForEach-Object { Set-NetConnectionProfile -InterfaceIndex $_.InterfaceIndex -NetworkCategory Private; \"Network '$($_.InterfaceAlias)' is now Private.\" }",
            confirm: null);
        _lastNetCheck = DateTime.MinValue;
    }

    private async Task StartSqlServer()
    {
        var name = Installation.SqlServiceFor(Cur.SqlInstance ?? _inst.SqlInstance ?? _sql.Text);
        if (name == null) return;
        var siteService = Cur.Service;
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
                    using var spar = new ServiceController(siteService);
                    if (spar.Status == ServiceControllerStatus.Stopped)
                    {
                        log("Starting the SPAR service …");
                        spar.Start();
                        spar.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromMinutes(2));
                        log("SPAR service is running.");
                    }
                }
                catch (InvalidOperationException) { /* SPAR service not installed yet */ }
            });
        });
        _lastDbCheck = DateTime.MinValue;
        await RefreshStatusAsync();
        var free = GC.GetGCMemoryInfo().TotalAvailableMemoryBytes;
        if (free > 0 && free < 12L * 1024 * 1024 * 1024)
            MessageBox.Show(this, "Tip: SQL Server stops by itself when the computer runs out of memory.\n\n" +
                "Close programs that are not needed on this computer, restart it if it has been on for a long time, " +
                "and for live use run the system on a server with at least 8 GB of memory (16 GB recommended).",
                Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
    }

    private async Task BackupNow()
    {
        var site = Cur;
        if (site.ConnectionString == null) return;
        await Busy($"Back up the {site.Label}", async log =>
        {
            var local = site.SqlIsLocal;
            if (local) Directory.CreateDirectory(site.BackupFolder);
            var cs = new SqlConnectionStringBuilder(site.ConnectionString) { ConnectTimeout = 15 }.ConnectionString;
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            var name = $"{c.Database}_{DateTime.Now:yyyyMMdd_HHmmss}.bak";
            // a SQL Server on another computer writes to its own default backup folder
            var file = local ? Path.Combine(site.BackupFolder, name) : name;
            log(local ? $"Backing up {c.Database} to {file} …" : $"Backing up {c.Database} to {name} in the default backup folder of the SQL Server computer {site.SqlInstance} …");
            await using var cmd = c.CreateCommand();
            cmd.CommandText = "BACKUP DATABASE @db TO DISK=@path WITH INIT, CHECKSUM, NAME=@name";
            cmd.CommandTimeout = 3600;
            cmd.Parameters.AddWithValue("@db", c.Database);
            cmd.Parameters.AddWithValue("@path", file);
            cmd.Parameters.AddWithValue("@name", "SPAR Workplace manual backup");
            await cmd.ExecuteNonQueryAsync();
            log(local ? $"Backup written ({new FileInfo(file).Length / 1024 / 1024.0:0.0} MB). Copy it to another machine or NAS as well."
                      : "Backup written on the SQL Server computer. Ask the database administrator to include that folder in the regular backups.");
        });
        _lastDbCheck = DateTime.MinValue;
    }

    private async Task Install()
    {
        if (_inst.PackageDir == null) return;
        if (!int.TryParse(_http80.Text, out var http) || http is < 1 or > 65535) { Warn("Enter a valid HTTP port."); return; }
        if (!int.TryParse(_https443.Text, out var https) || https is < 1 or > 65535) { Warn("Enter a valid HTTPS port."); return; }
        var pfx = _pfx.Text.Trim();
        if (pfx.Length > 0 && !File.Exists(pfx)) { Warn("The certificate file was not found."); return; }
        if (pfx.Length > 0 && _pfxPw.Text.Length == 0) { Warn("Enter the certificate password."); return; }
        bool reset = _reset.Checked;
        if (_inst.IsInstalled && pfx.Length > 0 && !reset)
        {
            if (!Confirm("A certificate was chosen, so the settings file must be rewritten (ports and certificate). Continue?")) return;
            reset = true;
        }
        // a different database, server or sign-in also needs the settings file rewritten
        bool dbChanged = _inst.IsInstalled && (
            !string.Equals(_inst.SqlInstance, _sql.Text.Trim(), StringComparison.OrdinalIgnoreCase) ||
            !string.Equals(_inst.Database, _db.Text.Trim(), StringComparison.OrdinalIgnoreCase) ||
            SqlLogin != !string.IsNullOrEmpty(_inst.SqlUser) ||
            (SqlLogin && !string.Equals(_inst.SqlUser, _sqlUser.Text.Trim(), StringComparison.OrdinalIgnoreCase)) ||
            (SqlLogin && _sqlPw.Text.Length > 0));
        if (dbChanged && !reset)
        {
            if (!Confirm("The database connection was changed, so the settings file must be rewritten. Continue?")) return;
            reset = true;
        }
        bool newConfig = !_inst.IsInstalled || reset;
        if (newConfig && !SqlLogin && Installation.SqlServiceFor(_sql.Text) == null)
        { Warn("This SQL Server is on another computer. Choose 'SQL login' under SQL sign-in and enter a login name and password."); return; }
        if (newConfig && SqlLogin)
        {
            if (!System.Text.RegularExpressions.Regex.IsMatch(_sqlUser.Text.Trim(), @"^[A-Za-z][A-Za-z0-9_.\-]{0,127}$")) { Warn("Enter a SQL login name (letters, numbers, dot, dash or underscore; starting with a letter)."); return; }
            if (_sqlPw.Text.Length < 8) { Warn("Enter a SQL login password of at least 8 characters."); return; }
            if (_sqlAdmin.Text.Trim().Length > 0 && _sqlAdminPw.Text.Length == 0) { Warn("Enter the SQL admin password, or leave the SQL admin login empty to use your Windows account."); return; }
        }
        if (!Confirm(_inst.IsInstalled
                ? "Update the installed system now? The website stops for about a minute; data and settings are kept.\n\nTip: take a backup first (Back up now)."
                : "Install the SPAR Workplace server on this computer now?")) return;

        static string Q(string s) => "'" + s.Replace("'", "''") + "'";
        var cmd = new StringBuilder($"& {Q(Path.Combine(_inst.PackageDir, "Install-Server.ps1"))}");
        cmd.Append($" -InstallDir {Q(_dir.Text.Trim())} -SqlInstance {Q(_sql.Text.Trim())} -Database {Q(_db.Text.Trim())}");
        cmd.Append($" -HostName {Q(_host.Text.Trim())} -HttpPort {http} -HttpsPort {https} -BackupFolder {Q(_bakDir.Text.Trim())}");
        if (pfx.Length > 0) cmd.Append($" -PfxPath {Q(pfx)} -PfxPassword (ConvertTo-SecureString $env:SPAR_PFX_PW -AsPlainText -Force)");
        if (reset) cmd.Append(" -ResetConfig");

        // secrets go to the installer through environment variables of its process only – never on its command line
        var env = new Dictionary<string, string>();
        if (pfx.Length > 0) env["SPAR_PFX_PW"] = _pfxPw.Text;
        if (newConfig && SqlLogin)
        {
            cmd.Append($" -SqlUser {Q(_sqlUser.Text.Trim())} -SqlPassword (ConvertTo-SecureString $env:SPAR_SQL_PW -AsPlainText -Force)");
            env["SPAR_SQL_PW"] = _sqlPw.Text;
            if (_sqlAdmin.Text.Trim().Length > 0)
            {
                cmd.Append($" -SqlAdminUser {Q(_sqlAdmin.Text.Trim())} -SqlAdminPassword (ConvertTo-SecureString $env:SPAR_SQLADMIN_PW -AsPlainText -Force)");
                env["SPAR_SQLADMIN_PW"] = _sqlAdminPw.Text;
            }
        }
        var output = new StringBuilder();
        var ok = await RunPowerShell(_inst.IsInstalled ? "Update" : "Install", cmd.ToString(), confirm: null, env.Count > 0 ? env : null, output);
        if (ok) { _sqlPw.Clear(); _sqlAdminPw.Clear(); _pfxPw.Clear(); }
        _inst = Installation.Detect();
        FillSites(); FillFromInstallation();
        _lastDbCheck = DateTime.MinValue;
        await RefreshStatusAsync();
        if (!ok) { Warn("The installation stopped with an error. Read the Log tab – the message says what to fix – then click the button again."); return; }
        var key = output.ToString().Split('\n').Select(l => l.Trim()).FirstOrDefault(l => l.StartsWith("First-time setup key:"));
        var msg = key != null
            ? $"Installed.\n\n{key}\n\nOpen the website now and complete First-time setup (choose 'Clean start' for live use)?"
            : "Done. Users should refresh their browser (F5); a data administrator should sign in first.\n\nOpen the website now?";
        if (MessageBox.Show(this, msg, Text, MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes) OpenUrl(WebsiteUrl());
    }

    private async Task InstallTestSite()
    {
        if (_inst.PackageDir == null || !File.Exists(Path.Combine(_inst.PackageDir, "Install-TestSite.ps1"))) { Warn("Install-TestSite.ps1 was not found next to SPAR-Manager.exe. Use an update package built after October 2026."); return; }
        if (!int.TryParse(_testPort.Text.Trim(), out var port) || port is < 1 or > 65535) { Warn("Enter a valid port for the test site, e.g. 8080."); return; }
        if (_inst.IsInstalled && (port == _inst.HttpPort || port == _inst.HttpsPort)) { Warn($"Port {port} is used by the live site. Choose another port."); return; }
        if (_testCopy.Checked && _inst.Database == null) { Warn("The live database name could not be read (start SPAR Manager as administrator), so the live data cannot be copied."); return; }
        var q = _testCopy.Checked
            ? $"Install or update the TEST site on port {port} and copy the live data ({_inst.Database}) into it?\n\nThe current test data is replaced. The live site keeps running and its data is only read."
            : $"Install or update the TEST site on port {port}?\n\nThe live site is not changed.";
        if (!Confirm(q)) return;
        static string Q(string s) => "'" + s.Replace("'", "''") + "'";
        // the live database is passed by name: since the fresh start it is not called SPAR_Lifecycle any more
        var cmd = $"& {Q(Path.Combine(_inst.PackageDir, "Install-TestSite.ps1"))} -HttpPort {port}" +
                  (_inst.Database != null ? $" -LiveDatabase {Q(_inst.Database)}" : "") + (_inst.SqlInstance != null ? $" -SqlInstance {Q(_inst.SqlInstance)}" : "") +
                  (_testCopy.Checked ? " -CopyLiveData" : "");
        var output = new StringBuilder();
        var ok = await RunPowerShell("Test site", cmd, confirm: null, null, output);
        _inst = Installation.Detect();
        FillSites(); FillFromInstallation();
        _lastDbCheck = _lastExtraCheck = DateTime.MinValue;
        if (!ok) { Warn("The test site could not be installed. Read the Log tab – the message says what to fix."); return; }
        WriteActivity($"Installed / updated the test site on port {port}" + (_testCopy.Checked ? $" with a copy of {_inst.Database}" : ""));
        _testCopy.Checked = false;
        var key = output.ToString().Split('\n').Select(l => l.Trim()).FirstOrDefault(l => l.StartsWith("First-time setup key:"));
        var msg = key != null ? $"Test site installed.\n\n{key}\n\nOpen it now and complete First-time setup (sample data is fine for training)?" : "Test site ready. Open it now?";
        if (MessageBox.Show(this, msg, Text, MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes) OpenUrl($"http://localhost:{port}/");
    }
    private async Task BuildPackage()
    {
        if (_inst.DevRoot == null) return;
        var src = _html.Text.Trim();
        if (src.Length == 0 || !File.Exists(src)) { Warn("Choose the new prototype HTML file first."); return; }
        static string Q(string s) => "'" + s.Replace("'", "''") + "'";
        var root = _inst.DevRoot;
        var index = Path.Combine(root, @"src\Spar.Lifecycle\wwwroot\index.html");
        var prev = Path.Combine(root, @"src\Spar.Lifecycle\wwwroot\index.previous.html");
        var script =
            $"Copy-Item {Q(index)} {Q(prev)} -Force; " +
            $"try {{ & {Q(Path.Combine(root, @"tools\Apply-ServerPatch.ps1"))} -Source {Q(src)} }} " +
            $"catch {{ Copy-Item {Q(prev)} {Q(index)} -Force; throw ('The new file could not be connected: ' + $_.Exception.Message + ' The previous version was kept - send this message to the developer.') }}; " +
            $"& {Q(Path.Combine(root, @"tools\Publish.ps1"))}";
        var ok = await RunPowerShell("Build update package", script, confirm: $"Build an update package from\n{src}?");
        _inst = Installation.Detect();
        FillFromInstallation();
        if (!ok) { Warn("The package could not be built. See the Log tab."); return; }
        var next = _inst.IsInstalled
            ? "The update package is ready.\n\nThis computer runs the SPAR service – go to the Install / Update tab and click Update to install it here.\n\nFor another server: copy the 'publish' folder there and run SPAR-Manager.exe."
            : "The update package is ready in the 'publish' folder.\n\nCopy that folder to the server, run SPAR-Manager.exe there and click Update.";
        MessageBox.Show(this, next, Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
        if (_inst.IsInstalled) _tabs.SelectedIndex = 0; else Process.Start("explorer.exe", Path.Combine(root, "publish"));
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

    private static void Set(Label l, string text, Color c) { l.Text = text; l.ForeColor = c; }
    private static string Short(string s) => s.Length > 140 ? s[..140] + "…" : s.Replace("\r", " ").Replace("\n", " ");
    private bool Confirm(string q) => MessageBox.Show(this, q, Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;
    private void Warn(string m) => MessageBox.Show(this, m, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
    private static void OpenUrl(string url) { try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { } }

    private void PickFolder(TextBox t)
    {
        using var d = new FolderBrowserDialog { SelectedPath = t.Text, UseDescriptionForTitle = true, Description = "Choose a folder" };
        if (d.ShowDialog(this) == DialogResult.OK) t.Text = d.SelectedPath;
    }
    private void PickFile(TextBox t, string filter, string? dir = null)
    {
        using var d = new OpenFileDialog { Filter = filter, InitialDirectory = dir ?? "" };
        if (d.ShowDialog(this) == DialogResult.OK) t.Text = d.FileName;
    }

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
        BackColor = Green, ForeColor = Color.White, FlatStyle = FlatStyle.Flat, FlatAppearance = { BorderColor = GreenDark }, Margin = new Padding(0, 0, 10, 0),
        Cursor = Cursors.Hand,
    };
}
