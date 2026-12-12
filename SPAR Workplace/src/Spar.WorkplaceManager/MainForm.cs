using System.Diagnostics;
using System.ServiceProcess;
using System.Text;
using System.Text.Json.Nodes;

namespace Spar.WorkplaceManager;

/// <summary>SPAR Workplace Server Manager (PostgreSQL edition) – install, update, run and back up SPAR Workplace without typing commands.</summary>
public sealed partial class MainForm : Form
{
    private static readonly Color Green = Color.FromArgb(0, 132, 71), GreenDark = Color.FromArgb(0, 91, 53), Red = Color.FromArgb(232, 50, 61),
        Amber = Color.FromArgb(176, 106, 0), Ink = Color.FromArgb(23, 34, 28), Muted = Color.FromArgb(90, 101, 96), Panel = Color.FromArgb(245, 247, 246);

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
    private readonly Label _svc = Val(), _pgSvc = Val(), _web = Val(), _dbs = Val(), _setup = Val(), _bak = Val(), _where = Val();
    private readonly LinkLabel _url = new() { AutoSize = true, Font = new Font("Segoe UI", 9.5f), Margin = new Padding(3, 4, 3, 4) };
    private readonly Button _copyKey = SmallButton("Copy key");
    private string? _setupKey;

    // actions
    private readonly Button _start = ActionButton("Start"), _stop = ActionButton("Stop"), _restart = ActionButton("Restart"),
        _open = ActionButton("Open website"), _backup = ActionButton("Back up now"), _backups = ActionButton("Backups folder"),
        _events = ActionButton("Recent log entries"), _settings = ActionButton("Settings file"), _startPg = ActionButton("Start PostgreSQL"), _allowNet = ActionButton("Allow other PCs");

    // install / update
    private readonly TextBox _dir = Input(@"C:\SPAR\Workplace"), _pgHost = Input("localhost"), _pgPort = Input("5432"), _db = Input("SPARWorkplaceDB"),
        _pgAdmin = Input("postgres"), _pgAdminPw = Input(""), _host = Input(Environment.MachineName), _http80 = Input("80"), _https443 = Input("443"),
        _pfx = Input(""), _pfxPw = Input(""), _bakDir = Input(@"C:\SPAR\Backups\Workplace");
    private readonly CheckBox _reset = new() { Text = "Rewrite settings (use when changing ports, the database or adding/renewing the certificate)", AutoSize = true, Font = new Font("Segoe UI", 9f) };
    private readonly Button _install = BigButton("Install / Update");
    private readonly Button _testInstall = BigButton("Install / update the test site");
    private readonly TextBox _testPort = Input("8080"), _testPgPw = Input("");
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
        Icon = new Icon(typeof(MainForm).Assembly.GetManifestResourceStream("Spar.WorkplaceManager.spar.ico")!);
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
        var p = new Panel { Dock = DockStyle.Top, Height = 88, BackColor = Green };
        var bar = new Panel { Dock = DockStyle.Bottom, Height = 5, BackColor = Red };
        var plate = new Panel { BackColor = Color.White, Location = new Point(14, 14), Size = new Size(190, 54), Padding = new Padding(10, 9, 10, 9) };
        plate.Controls.Add(new PictureBox { Image = Image.FromStream(typeof(MainForm).Assembly.GetManifestResourceStream("Spar.WorkplaceManager.spar-logo.png")!), SizeMode = PictureBoxSizeMode.Zoom, Dock = DockStyle.Fill });
        var t = new Label { Text = "SPAR Workplace Server Manager", ForeColor = Color.White, Font = new Font("Segoe UI Semibold", 16f), AutoSize = true, Location = new Point(220, 10) };
        var s = new Label { Text = "PostgreSQL edition – status, users, backups, install and update", ForeColor = Color.FromArgb(230, 244, 236), Font = new Font("Segoe UI", 9.5f), AutoSize = true, Location = new Point(222, 52) };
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
        Row("PostgreSQL service", _pgSvc);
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
        Row("Last database dump", _bak);
        Row("Installed in", _where);
        box.Controls.Add(t);
        return box;
    }

    private Control BuildActions()
    {
        var f = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(10, 8, 10, 8), BackColor = Panel };
        f.Controls.AddRange([_start, _stop, _restart, _startPg, _allowNet, _open, _backup, _backups, _events, _settings]);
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
        _pfxPw.UseSystemPasswordChar = _pgAdminPw.UseSystemPasswordChar = _testPgPw.UseSystemPasswordChar = true;
        var browseDir = SmallButton("Browse…"); browseDir.Click += (_, _) => PickFolder(_dir);
        var browsePfx = SmallButton("Browse…"); browsePfx.Click += (_, _) => PickFile(_pfx, "Certificate (*.pfx)|*.pfx");
        var browseBak = SmallButton("Browse…"); browseBak.Click += (_, _) => PickFolder(_bakDir);
        F("Install folder", _dir, browseDir);
        F("PostgreSQL server", _pgHost, null, "localhost when PostgreSQL 17 runs on this computer, otherwise its name or address");
        F("PostgreSQL port", _pgPort, null, "Usually 5432");
        F("Database name", _db, null, "Created by the installer if it does not exist (owner: the login spar_workplace)");
        F("PostgreSQL administrator", _pgAdmin, null, "Usually postgres – only used to create the login and the database");
        F("Administrator password", _pgAdminPw, null, "Needed for the first install or 'Rewrite settings'. Never stored");
        F("Website name", _host, null, "The DNS name staff will use, e.g. workplace.spar.lk (must match the certificate)");
        F("HTTP port", _http80, null, "80, or e.g. 8080 if IIS already uses port 80");
        F("HTTPS port", _https443);
        F("Certificate (.pfx)", _pfx, browsePfx, "Leave empty for a pilot without HTTPS");
        F("Certificate password", _pfxPw);
        F("Database dumps folder", _bakDir, browseBak, "Daily pg_dump files of the database");
        g.Controls.Add(new Label()); g.Controls.Add(_reset); g.Controls.Add(new Label());
        var bottom = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, Padding = new Padding(190, 10, 0, 0), FlowDirection = FlowDirection.TopDown, WrapContents = false };
        _installNote.MaximumSize = new Size(620, 0);
        bottom.Controls.Add(_install); bottom.Controls.Add(_installNote);
        _liveParts = [g, bottom];

        // test site (shown when "Test site" is chosen at the top)
        var t = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, FlowDirection = FlowDirection.TopDown, WrapContents = false };
        var tIntro = Note("The test site is a separate copy of the system for training and trying things out – its own service (SparWorkplaceTest), " +
                          "its own database (SPARWorkplaceTestDB with its own login) and its own address. Everything is allowed there: reset to sample data, clear data, import. " +
                          "It shows a red TEST SITE banner and sends no e-mail, SMS or WhatsApp to people.\n\n" +
                          "The live site never allows reset, clear or import, so live data cannot be wiped by mistake.");
        tIntro.MaximumSize = new Size(820, 0);
        var portRow = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Margin = new Padding(0, 12, 0, 4) };
        portRow.Controls.Add(new Label { Text = "Test site HTTP port", AutoSize = true, Margin = new Padding(3, 7, 12, 3), ForeColor = Ink });
        _testPort.Width = 80; portRow.Controls.Add(_testPort);
        portRow.Controls.Add(new Label { Text = "PostgreSQL administrator password", AutoSize = true, Margin = new Padding(24, 7, 12, 3), ForeColor = Ink });
        _testPgPw.Width = 200; portRow.Controls.Add(_testPgPw);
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
                         "The file is connected to the server, the server's permission rules are refreshed and a new installation package is made in 'publish-workplace'. " +
                         "Then install it with Install / Update (on this PC) or copy publish-workplace\\windows to the server and run SPAR-Workplace-Manager.exe there.");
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
        _startPg.Click += async (_, _) => await StartPostgres();
        _allowNet.Click += async (_, _) => await AllowOtherPcs();
        _stop.Click += async (_, _) => await ServiceAction("stop");
        _restart.Click += async (_, _) => await ServiceAction("restart");
        _open.Click += (_, _) => OpenUrl(WebsiteUrl());
        _url.LinkClicked += (_, _) => OpenUrl(WebsiteUrl());
        _backup.Click += async (_, _) => await BackupNow();
        _backups.Click += (_, _) => { Directory.CreateDirectory(Cur.BackupFolder); Process.Start("explorer.exe", Cur.BackupFolder); };
        _events.Click += async (_, _) => await RunPowerShell("Recent log entries",
            $"Get-WinEvent -FilterHashtable @{{LogName='Application';ProviderName='{Installation.ServiceName}'}} -MaxEvents 30 -ErrorAction SilentlyContinue | " +
            "ForEach-Object { '{0:yyyy-MM-dd HH:mm:ss}  {1,-12} {2}' -f $_.TimeCreated, $_.LevelDisplayName, ($_.Message -replace '\\s+',' ') }; " +
            "if (-not $?) { 'No log entries yet.' }", confirm: null);
        _settings.Click += (_, _) => { if (File.Exists(Cur.SettingsFile)) Process.Start("notepad.exe", Cur.SettingsFile); };
        _copyKey.Click += (_, _) => { if (_setupKey != null) { Clipboard.SetText(_setupKey); _copyKey.Text = "Copied"; } };
        _install.Click += async (_, _) => await Install();
        _testInstall.Click += async (_, _) => await InstallTestSite();
        _pickHtml.Click += (_, _) => PickFile(_html, "SPAR prototype (*.html)|*.html", Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads"));
        _build.Click += async (_, _) => await BuildPackage();
        _openPkg.Click += (_, _) => { var p = _inst.DevRoot == null ? null : Path.Combine(_inst.DevRoot, "publish-workplace"); if (p != null && Directory.Exists(p)) Process.Start("explorer.exe", p); };
        WireAdminEvents();
    }

    private void FillSites()
    {
        var keep = Math.Max(_which.SelectedIndex, 0);
        _filling = true;
        _which.Items.Clear();
        _which.Items.Add("Live – " + (_inst.IsInstalled ? $"{Installation.ServiceName}, port {_inst.Live.HttpPort}" : "not installed yet"));
        _which.Items.Add("Test site – " + (_inst.Test.Installed ? $"{_inst.Test.Service}, port {_inst.Test.HttpPort}" : "not installed"));
        _which.SelectedIndex = keep;
        _filling = false;
    }

    private void FillFromInstallation()
    {
        if (_which.Items.Count == 0) FillSites();
        foreach (var c in _liveParts) c.Visible = !Cur.Test;
        _testPanel.Visible = Cur.Test;
        if (_inst.Test.Installed) _testPort.Text = _inst.Test.HttpPort.ToString();
        _testInstall.Text = _inst.Test.Installed ? "Update the test site" : "Install the test site";
        _testNote.Text = _inst.PackageDir == null ? "Installation files not found. Run SPAR-Workplace-Manager.exe from the installation package (publish-workplace\\windows)." :
            _inst.Test.Installed ? $"Updates {_inst.Test.Service} in {_inst.Test.Dir} with the files in {_inst.PackageDir}. The test data is kept unless you tick the copy box." :
            $"Installs the test site next to the live system (the PostgreSQL administrator password is needed once). Files: {_inst.PackageDir}";
        _testNote.ForeColor = _inst.PackageDir == null ? Red : Muted;
        var live = _inst.Live;
        if (live.Installed)
        {
            _dir.Text = live.Dir!;
            if (live.PgHost is { Length: > 0 } h) _pgHost.Text = h;
            _pgPort.Text = live.PgPort.ToString();
            if (live.Database is { Length: > 0 } db) _db.Text = db;
            _http80.Text = live.HttpPort.ToString();
            if (live.HttpsPort is int hp) _https443.Text = hp.ToString();
            _bakDir.Text = live.BackupFolder;
        }
        _install.Text = live.Installed ? "Update" : "Install";
        FillSystems();
        _installNote.Text = _inst.PackageDir == null
            ? "Installation files not found. Run SPAR-Workplace-Manager.exe from the installation package (publish-workplace\\windows, made on the development PC)."
            : (live.Installed
                ? "Updates the installed system with the files in " + _inst.PackageDir + ". Settings, data and certificate are kept. The website pauses for about a minute."
                : "Creates the PostgreSQL login and database, installs the service, opens the firewall and starts the website. Files: " + _inst.PackageDir);
        _installNote.ForeColor = _inst.PackageDir == null ? Red : Muted;
        if (_inst.PgBin == null) { _installNote.Text += "\n\nPostgreSQL command line tools were not found on this computer – install PostgreSQL 17 first."; _installNote.ForeColor = Red; }

        _devNote.Text = _inst.DevRoot == null
            ? "This tab works on the development PC only (the SPAR project folder with 'tools' and 'src\\Spar.Workplace')."
            : _inst.RunningFromPublish
                ? "You started the copy inside 'publish-workplace', which is rebuilt by this step. Close it and start SPAR-Workplace-Manager.exe from another folder."
                : "Development folder: " + _inst.DevRoot;
        _devNote.ForeColor = _inst.DevRoot == null || _inst.RunningFromPublish ? Red : Muted;
        UpdateEnabled();
    }

    private void UpdateEnabled()
    {
        bool installed = Cur.Installed;
        foreach (var b in new[] { _start, _stop, _restart, _open, _backup, _events, _settings }) b.Enabled = installed && !_busy;
        _backups.Enabled = !_busy;
        if (_busy) _startPg.Enabled = _allowNet.Enabled = false;
        else _allowNet.Enabled = installed && _netPublic;
        _install.Enabled = _testInstall.Enabled = _inst.PackageDir != null && _inst.PgBin != null && !_busy;
        bool dev = _inst.DevRoot != null && !_inst.RunningFromPublish;
        _pickHtml.Enabled = _build.Enabled = dev && !_busy;
        _openPkg.Enabled = _inst.DevRoot != null;
    }

    private string WebsiteUrl()
    {
        var c = Cur;
        if (c.HttpsPort is int hp) return $"https://{_host.Text.Trim()}{(hp == 443 ? "" : ":" + hp)}/";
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

            // PostgreSQL service (when the database is on this computer)
            var pgLocal = site.Installed ? site.PgIsLocal : Installation.IsLocalHost(_pgHost.Text.Trim());
            ServiceControllerStatus? pgSt = null;
            if (pgLocal && _inst.PgService != null) { try { using var sq = new ServiceController(_inst.PgService); pgSt = sq.Status; } catch (InvalidOperationException) { } }
            if (!pgLocal) Set(_pgSvc, "On another server (" + (site.PgHost ?? _pgHost.Text) + ")", Muted);
            else if (_inst.PgService == null) Set(_pgSvc, "Not installed on this computer – install PostgreSQL 17", Red);
            else if (pgSt == null) Set(_pgSvc, $"Not found ({_inst.PgService})", Red);
            else Set(_pgSvc, $"{pgSt} ({_inst.PgService})" + (pgSt == ServiceControllerStatus.Stopped ? " – click Start PostgreSQL" : ""), pgSt == ServiceControllerStatus.Running ? Green : Red);
            if (!_busy) _startPg.Enabled = pgSt is ServiceControllerStatus.Stopped;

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

            // database (every 30 s)
            if (site.ConnectionString != null && DateTime.Now - _lastDbCheck > TimeSpan.FromSeconds(30))
            {
                _lastDbCheck = DateTime.Now;
                Set(_dbs, "Checking…", Muted);
                try
                {
                    await using var c = await Pg.OpenAsync(site.ConnectionString, 5);
                    var size = Convert.ToInt64(await Pg.ScalarAsync(c, "SELECT pg_database_size(current_database())"));
                    Set(_dbs, $"Online – {site.Database} on {site.PgHost}:{site.PgPort} (PostgreSQL {c.PostgreSqlVersion}, {size / 1024d / 1024:0.0} MB)", Green);
                }
                catch (Exception e) { Set(_dbs, "Cannot connect – " + Short(e.Message), Red); }
            }
            else if (site.ConnectionString == null) Set(_dbs, site.Installed ? "Unknown – the settings file could not be read (start the manager as administrator)" : "—", Muted);

            // network access from other PCs (every 60 s)
            if (DateTime.Now - _lastNetCheck > TimeSpan.FromSeconds(60)) { _lastNetCheck = DateTime.Now; await CheckNetworkAsync(); }

            // database dumps of this site
            if (!site.Installed) Set(_bak, "—", Muted);
            else try
            {
                var newest = Directory.Exists(site.BackupFolder) ? new DirectoryInfo(site.BackupFolder).GetFiles((site.Database ?? "") + "_*.dump").OrderByDescending(f => f.LastWriteTime).FirstOrDefault() : null;
                if (newest == null) Set(_bak, $"None yet in {site.BackupFolder} (the service writes one every day; or click Back up now)", site.Test ? Muted : Amber);
                else Set(_bak, $"{newest.LastWriteTime:yyyy-MM-dd HH:mm}  ({newest.Length / 1024d / 1024:0.0} MB)  {newest.Name}", DateTime.Now - newest.LastWriteTime > TimeSpan.FromHours(30) && !site.Test ? Amber : Green);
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

    private async Task StartPostgres()
    {
        var name = _inst.PgService;
        if (name == null) return;
        var siteService = Cur.Service;
        await Busy("Start PostgreSQL", async log =>
        {
            await Task.Run(() =>
            {
                using var sc = new ServiceController(name);
                log($"Starting {name} …");
                sc.Start();
                sc.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromMinutes(2));
                log("PostgreSQL is running.");
                try
                {
                    using var spar = new ServiceController(siteService);
                    if (spar.Status == ServiceControllerStatus.Stopped)
                    {
                        log("Starting the SPAR Workplace service …");
                        spar.Start();
                        spar.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromMinutes(2));
                        log("SPAR Workplace is running.");
                    }
                }
                catch (InvalidOperationException) { /* not installed yet */ }
            });
        });
        _lastDbCheck = DateTime.MinValue;
        await RefreshStatusAsync();
    }

    private async Task BackupNow()
    {
        var site = Cur;
        if (site.ConnectionString == null) return;
        await Busy($"Back up the {site.Label}", async log =>
        {
            log($"Dumping {site.Database} to {site.BackupFolder} …");
            var file = await Pg.DumpAsync(_inst, site.ConnectionString, site.BackupFolder, site.Database ?? "SPARWorkplaceDB", log);
            WriteActivity($"Database dump {Path.GetFileName(file)}");
            log($"Written {file} ({new FileInfo(file).Length / 1024d / 1024:0.0} MB). Copy it to another machine or the NAS as well (Backup and restore › Export).");
        });
        _lastDbCheck = DateTime.MinValue;
    }

    private static string Q(string s) => "'" + s.Replace("'", "''") + "'";

    private async Task Install()
    {
        if (_inst.PackageDir == null) return;
        if (!int.TryParse(_http80.Text, out var http) || http is < 1 or > 65535) { Warn("Enter a valid HTTP port."); return; }
        if (!int.TryParse(_https443.Text, out var https) || https is < 1 or > 65535) { Warn("Enter a valid HTTPS port."); return; }
        if (!int.TryParse(_pgPort.Text, out var pgPort) || pgPort is < 1 or > 65535) { Warn("Enter a valid PostgreSQL port (usually 5432)."); return; }
        if (!System.Text.RegularExpressions.Regex.IsMatch(_db.Text.Trim(), "^[A-Za-z][A-Za-z0-9_]{0,62}$")) { Warn("The database name may contain only letters, numbers and underscore, and must start with a letter."); return; }
        var pfx = _pfx.Text.Trim();
        if (pfx.Length > 0 && !File.Exists(pfx)) { Warn("The certificate file was not found."); return; }
        if (pfx.Length > 0 && _pfxPw.Text.Length == 0) { Warn("Enter the certificate password."); return; }
        bool reset = _reset.Checked;
        var live = _inst.Live;
        if (live.Installed && pfx.Length > 0 && !reset)
        {
            if (!Confirm("A certificate was chosen, so the settings file must be rewritten (ports and certificate). Continue?")) return;
            reset = true;
        }
        bool dbChanged = live.Installed && (!string.Equals(live.PgHost, _pgHost.Text.Trim(), StringComparison.OrdinalIgnoreCase) || live.PgPort != pgPort ||
                                            !string.Equals(live.Database, _db.Text.Trim(), StringComparison.Ordinal));
        if (dbChanged && !reset)
        {
            if (!Confirm("The database connection was changed, so the settings file must be rewritten. Continue?")) return;
            reset = true;
        }
        bool newConfig = !live.Installed || reset;
        if (newConfig && _pgAdminPw.Text.Length == 0) { Warn($"Enter the password of the PostgreSQL administrator ({_pgAdmin.Text.Trim()}). It is needed to create the login and the database, and is not stored."); return; }
        if (!Confirm(live.Installed
                ? "Update the installed system now? The website stops for about a minute; data and settings are kept.\n\nTip: take a backup first (Back up now)."
                : "Install SPAR Workplace on this computer now?")) return;

        var cmd = new StringBuilder($"& {Q(Path.Combine(_inst.PackageDir, "Install-Server.ps1"))}");
        cmd.Append($" -InstallDir {Q(_dir.Text.Trim())} -PgHost {Q(_pgHost.Text.Trim())} -PgPort {pgPort} -Database {Q(_db.Text.Trim())} -PgAdminUser {Q(_pgAdmin.Text.Trim())}");
        cmd.Append($" -HostName {Q(_host.Text.Trim())} -HttpPort {http} -HttpsPort {https} -BackupFolder {Q(_bakDir.Text.Trim())}");
        if (_inst.PgBin != null) cmd.Append($" -PgBin {Q(_inst.PgBin)}");
        if (pfx.Length > 0) cmd.Append($" -PfxPath {Q(pfx)} -PfxPassword (ConvertTo-SecureString $env:SPAR_PFX_PW -AsPlainText -Force)");
        if (reset) cmd.Append(" -ResetConfig");
        // secrets go to the installer through environment variables of its process only – never on its command line
        var env = new Dictionary<string, string>();
        if (pfx.Length > 0) env["SPAR_PFX_PW"] = _pfxPw.Text;
        if (newConfig) { cmd.Append(" -PgAdminPassword (ConvertTo-SecureString $env:SPAR_PG_ADMIN_PW -AsPlainText -Force)"); env["SPAR_PG_ADMIN_PW"] = _pgAdminPw.Text; }
        var output = new StringBuilder();
        var ok = await RunPowerShell(live.Installed ? "Update" : "Install", cmd.ToString(), confirm: null, env.Count > 0 ? env : null, output);
        if (ok) { _pgAdminPw.Clear(); _pfxPw.Clear(); }
        _inst = Installation.Detect();
        FillSites(); FillFromInstallation();
        _lastDbCheck = DateTime.MinValue;
        await RefreshStatusAsync();
        if (!ok) { Warn("The installation stopped with an error. Read the Log tab – the message says what to fix – then click the button again."); return; }
        WriteActivity(live.Installed ? "Updated the live system" : "Installed the live system");
        var key = output.ToString().Split('\n').Select(l => l.Trim()).FirstOrDefault(l => l.StartsWith("First-time setup key:"));
        var msg = key != null
            ? $"Installed.\n\n{key}\n\nOpen the website now and complete First-time setup (choose 'Clean start' for live use)?"
            : "Done. Users should refresh their browser (F5); a data administrator should sign in first.\n\nOpen the website now?";
        if (MessageBox.Show(this, msg, Text, MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes) OpenUrl(WebsiteUrl());
    }

    /// <summary>
    /// The test site is Install-Server.ps1 with its own service, folder, database and login (so the live login is never
    /// touched). "Copy the live data" dumps the live database (read only) and restores it into the test database.
    /// </summary>
    private async Task InstallTestSite()
    {
        if (_inst.PackageDir == null) return;
        if (!int.TryParse(_testPort.Text.Trim(), out var port) || port is < 1 or > 65535) { Warn("Enter a valid port for the test site, e.g. 8080."); return; }
        var live = _inst.Live;
        if (live.Installed && (port == live.HttpPort || port == live.HttpsPort)) { Warn($"Port {port} is used by the live site. Choose another port."); return; }
        var firstTime = !_inst.Test.Installed;
        if (firstTime && _testPgPw.Text.Length == 0) { Warn("Enter the PostgreSQL administrator password (needed once, to create the test database and its login)."); return; }
        if (_testCopy.Checked && live.ConnectionString == null) { Warn("The live settings could not be read (start the manager as administrator), so the live data cannot be copied."); return; }
        var q = _testCopy.Checked
            ? $"Install or update the TEST site on port {port} and copy the live data ({live.Database}) into it?\n\nThe current test data is replaced. The live site keeps running and its data is only read."
            : $"Install or update the TEST site on port {port}?\n\nThe live site is not changed.";
        if (!Confirm(q)) return;
        var host = live.PgHost ?? "localhost"; var pgPort = live.PgPort;
        var cmd = new StringBuilder($"& {Q(Path.Combine(_inst.PackageDir, "Install-Server.ps1"))}");
        cmd.Append($" -ServiceName {Installation.TestServiceName} -InstallDir 'C:\\SPAR\\WorkplaceTest' -Database 'SPARWorkplaceTestDB' -DbUser 'spar_workplace_test'");
        cmd.Append($" -PgHost {Q(host)} -PgPort {pgPort} -HttpPort {port} -SiteMode Test -BackupFolder 'C:\\SPAR\\Backups\\WorkplaceTest'");
        if (_inst.PgBin != null) cmd.Append($" -PgBin {Q(_inst.PgBin)}");
        var env = new Dictionary<string, string>();
        if (firstTime) { cmd.Append(" -PgAdminPassword (ConvertTo-SecureString $env:SPAR_PG_ADMIN_PW -AsPlainText -Force)"); env["SPAR_PG_ADMIN_PW"] = _testPgPw.Text; }
        var output = new StringBuilder();
        var ok = await RunPowerShell("Test site", cmd.ToString(), confirm: null, env.Count > 0 ? env : null, output);
        _inst = Installation.Detect();
        FillSites(); FillFromInstallation();
        _lastDbCheck = _lastExtraCheck = DateTime.MinValue;
        if (!ok) { Warn("The test site could not be installed. Read the Log tab – the message says what to fix."); return; }
        _testPgPw.Clear();
        if (_testCopy.Checked && _inst.Test.ConnectionString != null && live.ConnectionString != null)
        {
            var test = _inst.Test;
            await Busy("Copy the live data into the test site", async log =>
            {
                log($"Reading the live database {live.Database} (read only) …");
                var file = await Pg.DumpAsync(_inst, live.ConnectionString, test.BackupFolder, "live_copy_for_test", log);
                await StopServiceAsync(test.Service, log);
                try
                {
                    log($"Loading it into {test.Database} …");
                    var (code, errors) = await Pg.ToolAsync(_inst.PgRestore!, test.ConnectionString,
                        ["--clean", "--if-exists", "--no-owner", "--no-privileges", "--single-transaction", "--exit-on-error", file], log, test.Database);
                    if (code != 0) throw new InvalidOperationException("pg_restore failed: " + errors + " – the test data was not changed.");
                    log("The test site now has a copy of the live data.");
                }
                finally { await StartServiceAsync(test.Service, log); try { File.Delete(file); } catch (IOException) { } }
            });
        }
        WriteActivity($"Installed / updated the test site on port {port}" + (_testCopy.Checked ? $" with a copy of {live.Database}" : ""));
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
        var root = _inst.DevRoot;
        var index = Path.Combine(root, @"src\Spar.Workplace\wwwroot\index.html");
        var prev = Path.Combine(root, @"src\Spar.Workplace\wwwroot\index.previous.html");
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
            ? "The update package is ready.\n\nThis computer runs SPAR Workplace – go to the Install / Update tab and click Update to install it here.\n\nFor another server: copy publish-workplace\\windows there and run SPAR-Workplace-Manager.exe."
            : "The update package is ready in publish-workplace.\n\nWindows server: copy the 'windows' folder there and run SPAR-Workplace-Manager.exe. Linux and Docker: see publish-workplace\\README.md.";
        MessageBox.Show(this, next, Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
        if (_inst.IsInstalled) _tabs.SelectedIndex = 0; else Process.Start("explorer.exe", Path.Combine(root, "publish-workplace"));
    }

    private static async Task StopServiceAsync(string name, Action<string> log) => await Task.Run(() =>
    {
        try { using var sc = new ServiceController(name); if (sc.Status != ServiceControllerStatus.Stopped) { log($"Stopping {name} …"); sc.Stop(); sc.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromMinutes(2)); } }
        catch (InvalidOperationException) { /* not installed */ }
    });
    private static async Task StartServiceAsync(string name, Action<string> log) => await Task.Run(() =>
    {
        try { using var sc = new ServiceController(name); if (sc.Status == ServiceControllerStatus.Stopped) { log($"Starting {name} …"); sc.Start(); sc.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromMinutes(2)); } }
        catch (Exception e) when (e is InvalidOperationException or System.ServiceProcess.TimeoutException) { log($"Could not start {name}: {e.Message}"); }
    });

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
