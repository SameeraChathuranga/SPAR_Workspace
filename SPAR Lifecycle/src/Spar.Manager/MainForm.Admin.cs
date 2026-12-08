using System.Diagnostics;
using System.Security.Cryptography;
using System.ServiceProcess;
using System.Text;
using Microsoft.Data.SqlClient;

namespace Spar.Manager;

/// <summary>
/// Administrator tools of the SPAR Server Manager: the extended status (users, version, Partner Portal, test site,
/// memory, database state), user accounts and password reset for both systems, backup / export / restore, and database
/// health (repair a database left in "Recovery Pending").
/// </summary>
public sealed partial class MainForm
{
    // ---- extended status rows
    private readonly Label _users = Val(), _version = Val(), _testLine = Val(), _mem = Val();
    private DateTime _lastExtraCheck = DateTime.MinValue, _lastVersionCheck = DateTime.MinValue;

    // ---- users and passwords
    private readonly ComboBox _userSystem = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 330, Font = new Font("Segoe UI", 10f) };
    private readonly TextBox _userFind = new() { Width = 260, Font = new Font("Segoe UI", 10f), PlaceholderText = "Search name or user name" };
    private readonly ListView _userList = new() { View = View.Details, FullRowSelect = true, MultiSelect = false, HideSelection = false, Height = 330, Dock = DockStyle.Top, Font = new Font("Segoe UI", 9.5f), GridLines = true };
    private readonly Button _resetPw = BigButton("Reset password…"), _reloadUsers = SmallButton("Refresh list");
    private readonly Label _usersNote = Note("");
    private List<UserRow> _userRows = [];
    private sealed record UserRow(string Key, string UserName, string Name, string Roles, string Status, string LastSignIn, string Notes);
    private sealed record SystemDb(string Label, string Kind, string ConnectionString, string? Service);   // Kind: CORP | HD

    // ---- backup and restore
    private readonly ListView _bakList = new() { View = View.Details, FullRowSelect = true, MultiSelect = false, HideSelection = false, Height = 300, Dock = DockStyle.Top, Font = new Font("Segoe UI", 9.5f), GridLines = true };
    private readonly Button _bakAll = BigButton("Back up now"), _bakExport = SmallButton("Export selected…"), _bakRestore = SmallButton("Restore selected…"), _bakImport = SmallButton("Restore from a file…"), _bakRefresh = SmallButton("Refresh"), _bakOpen = SmallButton("Open folder");
    private readonly Label _bakNote = Note("");
    private TabPage _bakTab = null!;

    // ---- database health
    private readonly ListView _dbList = new() { View = View.Details, FullRowSelect = true, MultiSelect = false, HideSelection = false, Height = 170, Dock = DockStyle.Top, Font = new Font("Segoe UI", 9.5f), GridLines = true };
    private readonly Button _repair = BigButton("Repair databases"), _check = SmallButton("Health check (CHECKDB)"), _dbRefresh = SmallButton("Refresh"),
        _archive = SmallButton("Archive unused database…"), _fresh = SmallButton("Fresh start (new empty database)…");
    private readonly Label _healthNote = Note("");

    // ================================================================= layout

    private TabPage BuildUsersTab()
    {
        var tab = new TabPage("Users and passwords") { Padding = new Padding(14), BackColor = Color.White };
        var top = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, WrapContents = false, Padding = new Padding(0, 0, 0, 8) };
        top.Controls.Add(new Label { Text = "System", AutoSize = true, Margin = new Padding(0, 7, 8, 0), ForeColor = Ink });
        top.Controls.Add(_userSystem);
        top.Controls.Add(new Label { Text = "", Width = 16 });
        top.Controls.Add(_userFind);
        top.Controls.Add(_reloadUsers);
        foreach (var (h, w) in new[] { ("User name", 150), ("Name", 210), ("Role(s)", 260), ("Status", 90), ("Last sign-in", 130), ("Notes", 210) })
            _userList.Columns.Add(h, w);
        var bottom = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, FlowDirection = FlowDirection.TopDown, WrapContents = false, Padding = new Padding(0, 10, 0, 0) };
        _usersNote.MaximumSize = new Size(860, 0);
        bottom.Controls.Add(_resetPw); bottom.Controls.Add(_usersNote);
        tab.Controls.Add(bottom); tab.Controls.Add(_userList); tab.Controls.Add(top);
        tab.Enter += (_, _) => { if (_userList.Items.Count == 0) _ = LoadUsersAsync(); };
        return tab;
    }

    private TabPage BuildBackupTab()
    {
        var tab = new TabPage("Backup and restore") { Padding = new Padding(14), BackColor = Color.White };
        var intro = Note("Back up the corporate system's database with one click, copy a backup to a USB disk or the NAS, " +
                         "or put a backup back. Before a restore the current database is backed up first, so a restore can itself be undone. " +
                         "The SaveMor Partner Portal has its own backups in SaveMor Partner Portal Manager.");
        intro.Dock = DockStyle.Top; intro.MaximumSize = new Size(880, 0); intro.Margin = Padding.Empty;
        foreach (var (h, w) in new[] { ("Backup file", 430), ("Database", 210), ("Taken", 140), ("Size", 80) }) _bakList.Columns.Add(h, w);
        var buttons = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, WrapContents = true, Padding = new Padding(0, 10, 0, 0) };
        buttons.Controls.AddRange([_bakAll, _bakExport, _bakRestore, _bakImport, _bakOpen, _bakRefresh]);
        _bakNote.MaximumSize = new Size(880, 0); _bakNote.Dock = DockStyle.Top;
        tab.Controls.Add(_bakNote); tab.Controls.Add(buttons); tab.Controls.Add(_bakList); tab.Controls.Add(new Panel { Dock = DockStyle.Top, Height = 8 }); tab.Controls.Add(intro);
        tab.Enter += (_, _) => LoadBackups();
        return _bakTab = tab;
    }

    private TabPage BuildHealthTab()
    {
        var tab = new TabPage("Database health") { Padding = new Padding(14), BackColor = Color.White };
        var intro = Note("A database shows 'Recovery Pending' when SQL Server could not open it – on this kind of PC usually because it ran out of memory. " +
                         "Repair brings such databases back online, stops them closing themselves when idle (each re-open needs memory) and checks them for damage. " +
                         "The services are restarted afterwards. Nothing is deleted.");
        intro.Dock = DockStyle.Top; intro.MaximumSize = new Size(880, 0); intro.Margin = Padding.Empty;
        foreach (var (h, w) in new[] { ("Database", 250), ("Used by", 230), ("State", 150), ("Auto close", 80), ("Size", 80), ("Last backup", 140) }) _dbList.Columns.Add(h, w);
        var buttons = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, WrapContents = true, Padding = new Padding(0, 10, 0, 0) };
        buttons.Controls.AddRange([_repair, _check, _dbRefresh, _archive, _fresh]);
        _healthNote.MaximumSize = new Size(880, 0); _healthNote.Dock = DockStyle.Top;
        tab.Controls.Add(_healthNote); tab.Controls.Add(buttons); tab.Controls.Add(_dbList); tab.Controls.Add(new Panel { Dock = DockStyle.Top, Height = 8 }); tab.Controls.Add(intro);
        tab.Enter += async (_, _) => await LoadDatabasesAsync();
        return tab;
    }

    private void WireAdminEvents()
    {
        _userSystem.SelectedIndexChanged += async (_, _) => { if (_tabs.SelectedTab == _usersTab) await LoadUsersAsync(); else _userList.Items.Clear(); };
        _userFind.TextChanged += (_, _) => ShowUsers();
        _reloadUsers.Click += async (_, _) => await LoadUsersAsync();
        _resetPw.Click += async (_, _) => await ResetPasswordAsync();
        _userList.DoubleClick += async (_, _) => await ResetPasswordAsync();
        _bakAll.Click += async (_, _) => { await BackupNow(); LoadBackups(); };
        _bakExport.Click += (_, _) => ExportBackup();
        _bakRestore.Click += async (_, _) => { if (_bakList.SelectedItems.Count > 0) await RestoreAsync((string)_bakList.SelectedItems[0].Tag!); else Warn("Select a backup in the list first."); };
        _bakImport.Click += async (_, _) =>
        {
            using var d = new OpenFileDialog { Filter = "SQL Server backup (*.bak)|*.bak", Title = "Choose the backup to restore" };
            if (d.ShowDialog(this) == DialogResult.OK) await RestoreAsync(d.FileName);
        };
        _bakOpen.Click += (_, _) => { Directory.CreateDirectory(Cur.BackupFolder); Process.Start("explorer.exe", Cur.BackupFolder); };
        _bakRefresh.Click += (_, _) => LoadBackups();
        _repair.Click += async (_, _) => await RepairAsync();
        _check.Click += async (_, _) => await CheckDbAsync();
        _dbRefresh.Click += async (_, _) => await LoadDatabasesAsync();
        _archive.Click += async (_, _) => await ArchiveUnusedAsync();
        _fresh.Click += async (_, _) => await FreshStartAsync();
        FillSystems();
    }

    // ================================================================= systems and connections

    private List<SystemDb> Systems()
    {
        var l = new List<SystemDb>();
        // the site chosen at the top (live or test); the SaveMor helpdesk's accounts are in SaveMor Partner Portal Manager
        var c = Cur;
        if (c.ConnectionString != null) l.Add(new($"{(c.Test ? "Corporate TEST site" : "Corporate system (live)")} – {c.Database}", "CORP", c.ConnectionString, c.Service));
        return l;
    }
    private void FillSystems()
    {
        var keep = _userSystem.SelectedIndex;
        _userSystem.Items.Clear();
        foreach (var s in Systems()) _userSystem.Items.Add(s.Label);
        if (_userSystem.Items.Count > 0) _userSystem.SelectedIndex = keep >= 0 && keep < _userSystem.Items.Count ? keep : 0;
    }
    private static string Cs(string cs, int timeout = 8, string? db = null)
    {
        var b = new SqlConnectionStringBuilder(cs) { ConnectTimeout = timeout };
        if (db != null) b.InitialCatalog = db;
        return b.ConnectionString;
    }
    /// <summary>Every SPAR database on this SQL Server with who uses it (live, helpdesk, test).</summary>
    private Dictionary<string, string> DatabaseUsers()
    {
        var d = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        void Add(string? db, string who) { if (string.IsNullOrEmpty(db)) return; d[db] = d.TryGetValue(db, out var w) ? w + " + " + who : who; }
        Add(_inst.Database, "corporate (live)");
        Add(_inst.Helpdesk?.Database, "Partner Portal (live)");
        Add(_inst.TestSite?.Database, "corporate test site");
        Add(_inst.HelpdeskTest?.Database, "helpdesk test");
        return d;
    }
    /// <summary>Databases of the corporate system (live or test site) – the helpdesk's own databases are left to SaveMor Partner Portal Manager.</summary>
    private List<string> CorporateDatabases() => DatabaseUsers().Where(d => d.Value.Contains("corporate")).Select(d => d.Key).ToList();

    // ================================================================= extended status

    private async Task RefreshExtraStatusAsync()
    {
        // memory: the reason SQL Server stops answering on this kind of PC
        try
        {
            var ci = new Microsoft.VisualBasic.Devices.ComputerInfo();
            double free = ci.AvailablePhysicalMemory / 1024d / 1024 / 1024, total = ci.TotalPhysicalMemory / 1024d / 1024 / 1024;
            var sqlMb = _sqlMemoryMb;
            var text = $"{free:0.0} GB free of {total:0.0} GB" + (sqlMb > 0 ? $" · SQL Server using {sqlMb:N0} MB" : "");
            var low = free < 1.0 || (sqlMb > 0 && sqlMb < 200);
            Set(_mem, low ? text + " – LOW: close programs that are not needed (SQL Server may stop answering)" : text, low ? Red : free < 2 ? Amber : Green);
        }
        catch (Exception e) { Set(_mem, "Unknown (" + Short(e.Message) + ")", Muted); }

        // the other site (test when live is chosen, and the other way round)
        var other = Cur.Test ? _inst.Live : _inst.Test;
        await ServiceLineAsync(_testLine, other.Installed ? new Installation.OtherService(other.Service, other.Dir!, other.ConnectionString, other.HttpPort) : null,
            other.Test ? "Test site: not installed (choose Test site at the top, then Install / Update)" : "Live system: not installed", other.Test ? "Test site" : "Live system");

        // version: installed program compared with the update package (once a minute)
        if (DateTime.Now - _lastVersionCheck > TimeSpan.FromSeconds(60))
        {
            _lastVersionCheck = DateTime.Now;
            Set(_version, VersionText(out var color), color);
        }

        // users and database state (every 30 s, short time-outs: a struggling SQL Server must not freeze the window)
        if (DateTime.Now - _lastExtraCheck < TimeSpan.FromSeconds(30)) return;
        _lastExtraCheck = DateTime.Now;
        var site = Cur;
        if (site.ConnectionString == null) { Set(_users, "—", Muted); return; }
        try
        {
            await using (var m = new SqlConnection(Cs(site.ConnectionString, 5, "master")))
            {
                await m.OpenAsync();
                await using var cmd = m.CreateCommand(); cmd.CommandTimeout = 8;
                cmd.CommandText = "SELECT CAST(physical_memory_in_use_kb/1024 AS INT) FROM sys.dm_os_process_memory";
                try { _sqlMemoryMb = Convert.ToInt32(await cmd.ExecuteScalarAsync()); } catch (SqlException) { _sqlMemoryMb = 0; }
                cmd.CommandText = "SELECT state_desc FROM sys.databases WHERE name=@n";
                cmd.Parameters.AddWithValue("@n", site.Database);
                var state = (string?)await cmd.ExecuteScalarAsync() ?? "NOT FOUND";
                if (state != "ONLINE")
                {
                    Set(_dbs, $"{site.Database} is {state.Replace('_', ' ')} – open the Database health tab and click Repair", Red);
                    Set(_users, "—", Muted);
                    return;
                }
            }
            var parts = new List<string>();
            await using (var c = new SqlConnection(Cs(site.ConnectionString, 5)))
            {
                await c.OpenAsync();
                await using var cmd = c.CreateCommand(); cmd.CommandTimeout = 8;
                cmd.CommandText = """
                    SELECT COUNT(*) FROM dbo.Records WITH (NOLOCK) WHERE Collection='users' AND IsDeleted=0 AND JSON_VALUE(Data,'$.status')='ACTIVE';
                    SELECT COUNT(DISTINCT JSON_VALUE(a.Data,'$.userId')) FROM dbo.Records a WITH (NOLOCK)
                      JOIN dbo.Records r WITH (NOLOCK) ON r.Collection='roles' AND r.Id=JSON_VALUE(a.Data,'$.roleId')
                      WHERE a.Collection='userRoleAssignments' AND a.IsDeleted=0 AND ISNULL(JSON_VALUE(a.Data,'$.status'),'ACTIVE')='ACTIVE' AND JSON_VALUE(r.Data,'$.name') LIKE '%admin%';
                    """;
                await using var r = await cmd.ExecuteReaderAsync();
                await r.ReadAsync(); var n = r.GetInt32(0); await r.NextResultAsync(); await r.ReadAsync(); var a = r.GetInt32(0);
                parts.Add($"{n} active user(s), {a} with an administrator role");
            }
            Set(_users, string.Join("   ·   ", parts), Green);
        }
        catch (Exception e) when (e is SqlException or InvalidOperationException) { Set(_users, "Unknown – " + Short(e.Message), Muted); }
    }
    private int _sqlMemoryMb;

    private async Task ServiceLineAsync(Label l, Installation.OtherService? svc, string missing, string name)
    {
        if (svc == null) { Set(l, missing, Muted); return; }
        name += ": ";
        ServiceControllerStatus? st = null;
        try { using var sc = new ServiceController(svc.Name); st = sc.Status; } catch (InvalidOperationException) { }
        if (st != ServiceControllerStatus.Running) { Set(l, $"{name}{st?.ToString() ?? "Not found"} – {svc.Name}, http://localhost:{svc.Port}/", st == null ? Muted : Red); return; }
        try
        {
            using var res = await _http.GetAsync($"http://localhost:{svc.Port}/api/status");
            var ok = (int)res.StatusCode < 500;
            Set(l, $"{name}Running – http://localhost:{svc.Port}/" + (ok ? " responding" : $" not responding ({(int)res.StatusCode})") + (svc.Database != null ? $" · database {svc.Database}" : ""), ok ? Green : Red);
        }
        catch (Exception e) { Set(l, $"{name}Running – http://localhost:{svc.Port}/ not responding ({Short(e.Message)})", Red); }
    }

    private string VersionText(out Color color)
    {
        color = Muted;
        if (!Cur.Installed) return "—";
        var installed = Path.Combine(Cur.Dir!, "Spar.Lifecycle.dll");
        if (!File.Exists(installed)) return "Unknown";
        var built = File.GetLastWriteTime(installed);
        var pkg = _inst.PackageDir == null ? null : Path.Combine(_inst.PackageDir, "app", "Spar.Lifecycle.dll");
        if (pkg == null || !File.Exists(pkg)) { color = Ink; return $"Installed build {built:yyyy-MM-dd HH:mm}"; }
        try
        {
            bool same = Hash(installed) == Hash(pkg);
            color = same ? Green : Amber;
            return same ? $"Up to date (build {built:yyyy-MM-dd HH:mm}, same as the package)"
                        : $"Installed build {built:yyyy-MM-dd HH:mm} – the package has a newer one ({File.GetLastWriteTime(pkg):yyyy-MM-dd HH:mm}): click Update";
        }
        catch (IOException) { return $"Installed build {built:yyyy-MM-dd HH:mm}"; }
    }
    private static string Hash(string file) { using var s = File.OpenRead(file); return Convert.ToHexString(SHA256.HashData(s)); }

    // ================================================================= users and passwords

    private SystemDb? SelectedSystem() { var l = Systems(); return _userSystem.SelectedIndex >= 0 && _userSystem.SelectedIndex < l.Count ? l[_userSystem.SelectedIndex] : null; }

    private async Task LoadUsersAsync()
    {
        var sys = SelectedSystem();
        _userList.Items.Clear(); _userRows = [];
        if (sys == null) { _usersNote.Text = "No SPAR system is installed on this computer (or its settings cannot be read – start SPAR Manager as administrator)."; _usersNote.ForeColor = Red; return; }
        _usersNote.Text = "Loading…"; _usersNote.ForeColor = Muted;
        try
        {
            await using var c = new SqlConnection(Cs(sys.ConnectionString, 8));
            await c.OpenAsync();
            await using var cmd = c.CreateCommand(); cmd.CommandTimeout = 30;
            cmd.CommandText = sys.Kind == "CORP" ? """
                SELECT u.Id, JSON_VALUE(u.Data,'$.code'), JSON_VALUE(u.Data,'$.name'), JSON_VALUE(u.Data,'$.status'),
                  STUFF((SELECT ', ' + JSON_VALUE(r.Data,'$.name') FROM dbo.Records a WITH (NOLOCK) JOIN dbo.Records r WITH (NOLOCK) ON r.Collection='roles' AND r.Id=JSON_VALUE(a.Data,'$.roleId')
                         WHERE a.Collection='userRoleAssignments' AND a.IsDeleted=0 AND JSON_VALUE(a.Data,'$.userId')=u.Id AND ISNULL(JSON_VALUE(a.Data,'$.status'),'ACTIVE')='ACTIVE'
                         FOR XML PATH(''), TYPE).value('.','nvarchar(max)'),1,2,''),
                  JSON_VALUE(s.Data,'$.lastSignIn'), JSON_VALUE(s.Data,'$.lockedUntil'), c.MustChange, CASE WHEN c.UserId IS NULL THEN 0 ELSE 1 END
                FROM dbo.Records u WITH (NOLOCK)
                LEFT JOIN dbo.Records s WITH (NOLOCK) ON s.Collection='authState' AND s.Id='AUS-'+u.Id
                LEFT JOIN dbo.Credentials c ON c.UserId=u.Id
                WHERE u.Collection='users' AND u.IsDeleted=0
                ORDER BY JSON_VALUE(u.Data,'$.name')
                """ : """
                SELECT CAST(u.Id AS NVARCHAR(20)), u.UserName, u.Name, u.Status, u.Role + ' – ' + o.Name,
                  CONVERT(NVARCHAR(30), u.LastSignIn, 126), CONVERT(NVARCHAR(30), u.LockedUntil, 126), u.MustChange, CASE WHEN u.PasswordHash IS NULL THEN 0 ELSE 1 END
                FROM hd.Users u JOIN hd.Organisations o ON o.Id=u.OrgId ORDER BY u.Name
                """;
            await using var r = await cmd.ExecuteReaderAsync();
            string S(int i) => r.IsDBNull(i) ? "" : r.GetValue(i).ToString()!;
            while (await r.ReadAsync())
            {
                string roles, last, locked; bool must, hasPw;
                if (sys.Kind == "CORP") { roles = S(4); last = S(5); locked = S(6); must = !r.IsDBNull(7) && r.GetBoolean(7); hasPw = r.GetInt32(8) == 1; }
                else { roles = S(4); last = S(5); locked = S(6); must = r.GetBoolean(7); hasPw = r.GetInt32(8) == 1; }
                var notes = new List<string>();
                if (DateTime.TryParse(locked, null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var lu) && lu > DateTime.UtcNow) notes.Add($"LOCKED until {lu.ToLocalTime():HH:mm}");
                if (!hasPw) notes.Add("no password yet");
                if (must) notes.Add("must change password");
                var lastText = DateTime.TryParse(last, null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var ls) ? ls.ToLocalTime().ToString("yyyy-MM-dd HH:mm") : "never";
                _userRows.Add(new UserRow(S(0), S(1), S(2), roles, S(3), lastText, string.Join(", ", notes)));
            }
            ShowUsers();
            _usersNote.Text = $"{_userRows.Count} account(s). Select a person and click Reset password (or double-click). They get a temporary password and must choose their own when they sign in; a lockout ends at once.";
        }
        catch (Exception e) when (e is SqlException or InvalidOperationException)
        {
            _usersNote.Text = "Cannot read the accounts: " + Short(e.Message) + " – if the database is in 'Recovery Pending', use the Database health tab first.";
            _usersNote.ForeColor = Red;
        }
    }
    private void ShowUsers()
    {
        var q = _userFind.Text.Trim();
        _userList.BeginUpdate(); _userList.Items.Clear();
        foreach (var u in _userRows.Where(u => q.Length == 0 || u.UserName.Contains(q, StringComparison.OrdinalIgnoreCase) || u.Name.Contains(q, StringComparison.OrdinalIgnoreCase)))
        {
            var it = new ListViewItem([u.UserName, u.Name, u.Roles, u.Status, u.LastSignIn, u.Notes]) { Tag = u };
            if (u.Notes.Contains("LOCKED")) it.ForeColor = Red; else if (u.Status is not ("ACTIVE" or "")) it.ForeColor = Muted;
            _userList.Items.Add(it);
        }
        _userList.EndUpdate();
    }

    private async Task ResetPasswordAsync()
    {
        var sys = SelectedSystem();
        if (sys == null || _userList.SelectedItems.Count == 0) { Warn("Select a person in the list first."); return; }
        var u = (UserRow)_userList.SelectedItems[0].Tag!;
        var pw = PromptPassword(u, sys.Kind == "CORP" ? 10 : 10);
        if (pw == null) return;
        await Busy($"Reset password for {u.UserName} ({sys.Label})", async log =>
        {
            var salt = RandomNumberGenerator.GetBytes(16);
            var hash = Convert.ToBase64String(Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(pw), salt, 310_000, HashAlgorithmName.SHA256, 32));
            await using var c = new SqlConnection(Cs(sys.ConnectionString, 10));
            await c.OpenAsync();
            await using var cmd = c.CreateCommand(); cmd.CommandTimeout = 30;
            cmd.Parameters.AddWithValue("@id", u.Key); cmd.Parameters.AddWithValue("@h", hash); cmd.Parameters.AddWithValue("@s", Convert.ToBase64String(salt));
            cmd.Parameters.AddWithValue("@who", "Reset in SPAR Server Manager by " + Environment.UserDomainName + "\\" + Environment.UserName);
            cmd.CommandText = sys.Kind == "CORP" ? """
                SET XACT_ABORT ON;
                UPDATE dbo.Credentials SET Hash=@h, Salt=@s, Iterations=310000, MustChange=1, SetAt=SYSUTCDATETIME() WHERE UserId=@id;
                IF @@ROWCOUNT=0 INSERT dbo.Credentials(UserId,Hash,Salt,Iterations,MustChange,SetAt) VALUES(@id,@h,@s,310000,1,SYSUTCDATETIME());
                """ : """
                SET XACT_ABORT ON; BEGIN TRAN;
                UPDATE hd.Users SET PasswordHash=@h, PasswordSalt=@s, PasswordIter=310000, PasswordSetAt=SYSUTCDATETIME(), MustChange=1, FailedCount=0, LockedUntil=NULL,
                  Status=CASE WHEN Status='INVITED' THEN 'ACTIVE' ELSE Status END WHERE Id=CAST(@id AS INT);
                INSERT hd.Audit(At,UserId,Ip,Action,Entity,EntityId,Details) VALUES(SYSUTCDATETIME(),NULL,'SPAR-Manager','PASSWORD_RESET','User',@id,@who);
                COMMIT;
                """;
            await cmd.ExecuteNonQueryAsync();
            WriteActivity($"{sys.Label}: password reset for {u.UserName} ({u.Name})");
            log($"A temporary password is set for {u.UserName}; it is copied to the clipboard. Give it to the person – they must choose their own password when they sign in.");
            if (sys.Kind == "CORP") log("A lockout ends with the new password. (Versions installed before 23 Oct 2026 pick up the new password only after Restart.)");
        });
        await LoadUsersAsync();
        _tabs.SelectedTab = _usersTab;
    }

    /// <summary>Asks for a temporary password; suggests a random one that meets the rules.</summary>
    private string? PromptPassword(UserRow u, int min)
    {
        const string letters = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz", digits = "23456789";
        var sb = new StringBuilder("Spar");
        for (var i = 0; i < 5; i++) sb.Append(letters[RandomNumberGenerator.GetInt32(letters.Length)]);
        for (var i = 0; i < 3; i++) sb.Append(digits[RandomNumberGenerator.GetInt32(digits.Length)]);
        using var f = new Form
        {
            Text = "Reset password", FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterParent,
            MinimizeBox = false, MaximizeBox = false, ClientSize = new Size(470, 200), Font = Font, BackColor = Color.White,
        };
        var l = new Label { Text = $"New temporary password for {u.Name} ({u.UserName})\n{min}+ characters with letters and numbers, not the user name.\nGive it to the person; they choose their own password when they sign in.", AutoSize = true, Location = new Point(16, 14) };
        var t = new TextBox { Text = sb.ToString(), Location = new Point(18, 92), Width = 430, Font = new Font("Consolas", 11f) };
        var ok = new Button { Text = "Set password", DialogResult = DialogResult.OK, Location = new Point(232, 146), Size = new Size(120, 36), BackColor = Green, ForeColor = Color.White, FlatStyle = FlatStyle.Flat };
        var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Location = new Point(360, 146), Size = new Size(88, 36) };
        f.Controls.AddRange([l, t, ok, cancel]);
        f.AcceptButton = ok; f.CancelButton = cancel;
        while (f.ShowDialog(this) == DialogResult.OK)
        {
            var p = t.Text;
            var part = u.UserName.Split('.')[0].ToLowerInvariant();
            if (p.Length >= min && p.Any(char.IsLetter) && p.Any(char.IsDigit) && (part.Length == 0 || !p.ToLowerInvariant().Contains(part)))
            {
                try { Clipboard.SetText(p); } catch (System.Runtime.InteropServices.ExternalException) { }
                return p;
            }
            Warn($"The password must be at least {min} characters, contain letters and numbers, and not include the user name.");
        }
        return null;
    }

    private void WriteActivity(string what)
    {
        try
        {
            var dir = Path.Combine(Cur.Dir ?? _inst.InstallDir ?? AppContext.BaseDirectory, "App_Data");
            Directory.CreateDirectory(dir);
            File.AppendAllText(Path.Combine(dir, "manager-activity.log"), $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  {Environment.UserDomainName}\\{Environment.UserName}  {what}{Environment.NewLine}");
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    // ================================================================= backup, export, restore

    private void LoadBackups()
    {
        _bakList.BeginUpdate(); _bakList.Items.Clear();
        try
        {
            var site = Cur;
            var folder = site.BackupFolder;
            // this site's backups only (live: its database; test site: the test database)
            var files = Directory.Exists(folder)
                ? new DirectoryInfo(folder).GetFiles("*.bak").Where(f => site.Database == null || f.Name.StartsWith(site.Database + "_", StringComparison.OrdinalIgnoreCase) || (!site.Test && f.Name.StartsWith("SPAR_", StringComparison.OrdinalIgnoreCase)))
                    .OrderByDescending(f => f.LastWriteTime).Take(300).ToList()
                : [];
            foreach (var f in files)
            {
                var db = System.Text.RegularExpressions.Regex.Match(f.Name, @"^(.+?)_(before_.+_|final_.+_)?\d{8}_\d{6}\.bak$") is { Success: true } m ? m.Groups[1].Value : "?";
                _bakList.Items.Add(new ListViewItem([f.Name, db, f.LastWriteTime.ToString("yyyy-MM-dd HH:mm"), $"{f.Length / 1024d / 1024:0.0} MB"]) { Tag = f.FullName });
            }
            _bakNote.Text = files.Count == 0 ? $"No backups of the {site.Label} yet in {folder}." : $"{files.Count} backup file(s) of the {site.Label} in {folder}. Keep a copy away from this PC too (Export selected…).";
            _bakNote.ForeColor = Muted;
        }
        catch (Exception e) { _bakNote.Text = "Cannot read the backups folder: " + e.Message; _bakNote.ForeColor = Red; }
        _bakList.EndUpdate();
    }
    private void ExportBackup()
    {
        if (_bakList.SelectedItems.Count == 0) { Warn("Select a backup in the list first."); return; }
        var src = (string)_bakList.SelectedItems[0].Tag!;
        using var d = new SaveFileDialog { FileName = Path.GetFileName(src), Filter = "SQL Server backup (*.bak)|*.bak", Title = "Copy the backup to (e.g. a USB disk or the NAS)" };
        if (d.ShowDialog(this) != DialogResult.OK) return;
        try { File.Copy(src, d.FileName, true); WriteActivity($"Exported backup {Path.GetFileName(src)} to {d.FileName}"); MessageBox.Show(this, "Copied to\n" + d.FileName + "\n\nKeep it somewhere safe – it contains personal data.", Text, MessageBoxButtons.OK, MessageBoxIcon.Information); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Warn("The copy failed: " + e.Message); }
    }

    private async Task RestoreAsync(string file)
    {
        var site = Cur;
        if (site.ConnectionString == null || site.Database == null) return;
        var target = site.Database;
        string backupDb;
        try
        {
            await using var c = new SqlConnection(Cs(site.ConnectionString, 10, "master"));
            await c.OpenAsync();
            await using var cmd = c.CreateCommand(); cmd.CommandTimeout = 120;
            cmd.CommandText = "RESTORE HEADERONLY FROM DISK=@f"; cmd.Parameters.AddWithValue("@f", file);
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) { Warn("This file holds no backup."); return; }
            backupDb = r["DatabaseName"].ToString()!;
        }
        catch (SqlException e) { Warn("SQL Server cannot read this backup: " + e.Message + "\n\n(A backup from a newer SQL Server version cannot be restored on an older one.)"); return; }

        // it goes back into the database of the site chosen at the top (live or test)
        var services = new List<string> { site.Service };
        var live = !site.Test;
        var other = !string.Equals(backupDb, target, StringComparison.OrdinalIgnoreCase);
        if (!TypedConfirm($"Restore {Path.GetFileName(file)} into the {site.Label.ToUpperInvariant()} database {target}?\n\n" +
                          (other ? $"Note: this backup was taken from {backupDb}.\n" : "") +
                          $"Everything changed in {target} since that backup will be replaced. First a safety backup of the current {target} is taken, " +
                          $"so this can be undone.\nThe service {site.Service} stops meanwhile.\n\nType RESTORE to continue.", "RESTORE")) return;
        await Busy($"Restore {target} from {Path.GetFileName(file)}", async log =>
        {
            await using var c = new SqlConnection(Cs(site.ConnectionString, 15, "master"));
            await c.OpenAsync();
            async Task Run(string sql, params (string, object)[] ps)
            {
                await using var cmd = c.CreateCommand(); cmd.CommandTimeout = 3600; cmd.CommandText = sql;
                foreach (var (n, v) in ps) cmd.Parameters.AddWithValue(n, v);
                await cmd.ExecuteNonQueryAsync();
            }
            // 1 safety backup of what is there now (skipped when the database cannot be read, e.g. Recovery Pending)
            string? state;
            await using (var cmd = c.CreateCommand()) { cmd.CommandText = "SELECT state_desc FROM sys.databases WHERE name=@n"; cmd.Parameters.AddWithValue("@n", target); state = (string?)await cmd.ExecuteScalarAsync(); }
            Directory.CreateDirectory(site.BackupFolder);
            if (state == "ONLINE")
            {
                var safety = Path.Combine(site.BackupFolder, $"{target}_before_restore_{DateTime.Now:yyyyMMdd_HHmmss}.bak");
                log($"Safety backup of the current {target} → {safety}");
                await Run("BACKUP DATABASE @db TO DISK=@p WITH COPY_ONLY, INIT, CHECKSUM", ("@db", target), ("@p", safety));
            }
            else log($"{target} is {state ?? "missing"} – no safety backup possible; the restore replaces it.");
            // 2 stop the services that use it
            foreach (var s in services) await Task.Run(() => { using var sc = new ServiceController(s); if (sc.Status != ServiceControllerStatus.Stopped) { log($"Stopping {s} …"); sc.Stop(); sc.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromMinutes(2)); } });
            try
            {
                // 3 restore over the existing files (logical names from the backup → the database's current file paths)
                var moves = new StringBuilder();
                var existing = new Dictionary<string, string>();   // ROWS/LOG -> path of the current database
                await using (var cmd = c.CreateCommand())
                {
                    cmd.CommandText = "SELECT type_desc, physical_name FROM sys.master_files WHERE database_id=DB_ID(@n)"; cmd.Parameters.AddWithValue("@n", target);
                    await using var r = await cmd.ExecuteReaderAsync(); while (await r.ReadAsync()) existing.TryAdd(r.GetString(0), r.GetString(1));
                }
                string dataDir;
                await using (var cmd = c.CreateCommand()) { cmd.CommandText = "SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(400))"; dataDir = (string?)await cmd.ExecuteScalarAsync() ?? ""; }
                var parms = new List<(string, object)> { ("@f", file) };
                await using (var cmd = c.CreateCommand())
                {
                    cmd.CommandText = "RESTORE FILELISTONLY FROM DISK=@f"; cmd.Parameters.AddWithValue("@f", file);
                    await using var r = await cmd.ExecuteReaderAsync();
                    var n = 0;
                    while (await r.ReadAsync())
                    {
                        var logical = r["LogicalName"].ToString()!; var type = r["Type"].ToString(); // D data, L log
                        var key = type == "L" ? "LOG" : "ROWS";
                        var path = existing.TryGetValue(key, out var p) && n < 2 ? p : Path.Combine(dataDir, $"{target}{(type == "L" ? "_log.ldf" : n == 0 ? ".mdf" : $"_{n}.ndf")}");
                        moves.Append($", MOVE @l{n} TO @p{n}"); parms.Add(($"@l{n}", logical)); parms.Add(($"@p{n}", path)); n++;
                    }
                }
                if (state == "ONLINE") { log("Closing open connections …"); await Run($"ALTER DATABASE [{target.Replace("]", "]]")}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE"); }
                log("Restoring …");
                await Run($"RESTORE DATABASE [{target.Replace("]", "]]")}] FROM DISK=@f WITH REPLACE, RECOVERY{moves}", parms.ToArray());
                await Run($"ALTER DATABASE [{target.Replace("]", "]]")}] SET MULTI_USER; ALTER DATABASE [{target.Replace("]", "]]")}] SET AUTO_CLOSE OFF");
                WriteActivity($"Restored {target} from {file}");
                log($"{target} is restored from {Path.GetFileName(file)}.");
            }
            finally
            {
                // 4 start the services again in any case
                foreach (var s in services) await Task.Run(() => { try { using var sc = new ServiceController(s); if (sc.Status == ServiceControllerStatus.Stopped) { log($"Starting {s} …"); sc.Start(); sc.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromMinutes(2)); } } catch (Exception e) { log($"Could not start {s}: {e.Message}"); } });
            }
            if (live) log("Users should refresh their browser (F5). Changes made after the backup was taken are not in the system any more.");
        });
        LoadBackups();
        _lastDbCheck = _lastExtraCheck = DateTime.MinValue;
    }

    private bool TypedConfirm(string text, string word)
    {
        using var f = new Form
        {
            Text = "Please confirm", FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterParent,
            MinimizeBox = false, MaximizeBox = false, ClientSize = new Size(560, 300), Font = Font, BackColor = Color.White,
        };
        var l = new Label { Text = text, Location = new Point(16, 14), Size = new Size(528, 190) };
        var t = new TextBox { Location = new Point(18, 208), Width = 200, Font = new Font("Consolas", 11f) };
        var ok = new Button { Text = "Continue", DialogResult = DialogResult.OK, Location = new Point(344, 250), Size = new Size(110, 36), BackColor = Red, ForeColor = Color.White, FlatStyle = FlatStyle.Flat };
        var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Location = new Point(462, 250), Size = new Size(82, 36) };
        f.Controls.AddRange([l, t, ok, cancel]); f.AcceptButton = ok; f.CancelButton = cancel;
        return f.ShowDialog(this) == DialogResult.OK && t.Text.Trim() == word;
    }

    // ================================================================= database health

    private async Task LoadDatabasesAsync()
    {
        _dbList.Items.Clear();
        if (_inst.ConnectionString == null) { _healthNote.Text = "The SPAR settings could not be read – start SPAR Manager as administrator."; _healthNote.ForeColor = Red; return; }
        var users = DatabaseUsers();
        try
        {
            await using var c = new SqlConnection(Cs(_inst.ConnectionString, 8, "master"));
            await c.OpenAsync();
            await using var cmd = c.CreateCommand(); cmd.CommandTimeout = 20;
            cmd.CommandText = """
                SELECT d.name, d.state_desc, d.is_auto_close_on, (SELECT SUM(CAST(size AS BIGINT))*8/1024 FROM sys.master_files f WHERE f.database_id=d.database_id),
                  (SELECT MAX(b.backup_finish_date) FROM msdb.dbo.backupset b WHERE b.database_name=d.name AND b.type='D')
                FROM sys.databases d WHERE d.name LIKE 'SPAR[_]%' OR d.name LIKE 'SaveMor[_]%' ORDER BY d.name
                """;
            await using var r = await cmd.ExecuteReaderAsync();
            int bad = 0, auto = 0;
            while (await r.ReadAsync())
            {
                var name = r.GetString(0); var state = r.GetString(1); var ac = r.GetBoolean(2);
                if (state != "ONLINE") bad++; if (ac) auto++;
                var it = new ListViewItem([name, users.TryGetValue(name, out var u) ? u : "not used by any SPAR service", state.Replace('_', ' '), ac ? "on" : "off",
                    r.IsDBNull(3) ? "" : $"{r.GetInt64(3)} MB", r.IsDBNull(4) ? "never" : r.GetDateTime(4).ToString("yyyy-MM-dd HH:mm")]) { Tag = name };
                if (state != "ONLINE") it.ForeColor = Red;
                _dbList.Items.Add(it);
            }
            _healthNote.Text = bad > 0 ? $"{bad} database(s) cannot be opened. Close programs that are not needed (Word, browsers) so the PC has free memory, then click Repair databases."
                : auto > 0 ? $"All databases are online. {auto} still close themselves when idle – Repair turns that off (recommended)."
                : "All databases are online and stay open. Use Health check now and then.";
            _healthNote.ForeColor = bad > 0 ? Red : auto > 0 ? Amber : Green;
        }
        catch (Exception e) when (e is SqlException or InvalidOperationException) { _healthNote.Text = "Cannot reach SQL Server: " + Short(e.Message); _healthNote.ForeColor = Red; }
    }

    private async Task RepairAsync()
    {
        if (_inst.ConnectionString == null) return;
        if (!Confirm("Repair the SPAR databases?\n\n• databases in 'Recovery Pending' are brought back online (SQL Server repeats its recovery)\n• auto-close is turned off so they stay open\n• each database is checked for damage\n• the SPAR services are restarted\n\nNothing is deleted. Close programs you do not need first, so the PC has free memory.")) return;
        await Busy("Repair databases", async log =>
        {
            await using var c = new SqlConnection(Cs(_inst.ConnectionString, 15, "master"));
            await c.OpenAsync();
            var dbs = new List<(string Name, string State, bool AutoClose)>();
            await using (var cmd = c.CreateCommand())
            {
                cmd.CommandText = "SELECT name, state_desc, is_auto_close_on FROM sys.databases WHERE name LIKE 'SPAR[_]%'";   // SaveMor_* : SaveMor Partner Portal Manager
                await using var r = await cmd.ExecuteReaderAsync(); while (await r.ReadAsync()) dbs.Add((r.GetString(0), r.GetString(1), r.GetBoolean(2)));
            }
            async Task Run(string sql, int timeout = 1800) { await using var cmd = c.CreateCommand(); cmd.CommandTimeout = timeout; cmd.CommandText = sql; await cmd.ExecuteNonQueryAsync(); }
            var failed = new List<string>();
            foreach (var d in dbs)
            {
                var q = "[" + d.Name.Replace("]", "]]") + "]";
                try
                {
                    if (d.State is "RECOVERY_PENDING" or "OFFLINE") { log($"{d.Name}: {d.State.Replace('_', ' ')} – bringing it online …"); await Run($"ALTER DATABASE {q} SET ONLINE"); log($"{d.Name}: online."); }
                    else if (d.State != "ONLINE") { log($"{d.Name}: {d.State} – cannot be repaired here (needs a restore from backup)."); failed.Add(d.Name); continue; }
                    if (d.AutoClose) { await Run($"ALTER DATABASE {q} SET AUTO_CLOSE OFF"); log($"{d.Name}: auto-close turned off."); }
                    log($"{d.Name}: checking for damage …");
                    await Run($"DBCC CHECKDB({q}) WITH NO_INFOMSGS, PHYSICAL_ONLY");
                    log($"{d.Name}: OK.");
                }
                catch (SqlException e) { failed.Add(d.Name); log($"{d.Name}: FAILED – {e.Message}"); }
            }
            WriteActivity("Repair databases: " + (failed.Count == 0 ? "all OK" : "problems with " + string.Join(", ", failed)));
            // restart the services so they reconnect
            foreach (var s in new[] { Installation.ServiceName, _inst.TestSite?.Name }.Where(s => s != null))
                await Task.Run(() =>
                {
                    try
                    {
                        using var sc = new ServiceController(s!);
                        if (sc.Status == ServiceControllerStatus.Running) { log($"Restarting {s} …"); sc.Stop(); sc.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromMinutes(1)); }
                        if (sc.Status == ServiceControllerStatus.Stopped) { sc.Start(); sc.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromMinutes(1)); }
                    }
                    catch (Exception e) when (e is InvalidOperationException or System.ServiceProcess.TimeoutException) { log($"{s}: {e.Message}"); }
                });
            log(failed.Count == 0 ? "All SPAR databases are online and healthy." : "Some databases could not be repaired: " + string.Join(", ", failed) + ". Free some memory and try again, or restore them from a backup (Backup and restore tab).");
        });
        _lastDbCheck = _lastExtraCheck = DateTime.MinValue;
        await LoadDatabasesAsync();
    }

    /// <summary>
    /// Takes an old SPAR database that no service uses any more out of SQL Server: a final backup first, then the database
    /// is taken offline and removed from SQL Server, and its files are moved to an archive folder in the Backups folder
    /// (with a READ-ME on how to attach them again). Nothing is destroyed.
    /// </summary>
    private async Task ArchiveUnusedAsync()
    {
        if (_inst.ConnectionString == null) return;
        if (_dbList.SelectedItems.Count == 0) { Warn("Select the old database in the list first."); return; }
        var db = (string)_dbList.SelectedItems[0].Tag!;
        if (DatabaseUsers().TryGetValue(db, out var who)) { Warn($"{db} is used by: {who}. Only a database that no service uses can be archived."); return; }
        if (!db.StartsWith("SPAR_", StringComparison.OrdinalIgnoreCase)) { Warn($"{db} is not a corporate database. SaveMor helpdesk databases are looked after in SaveMor Partner Portal Manager."); return; }
        if (db.EndsWith("_Dev", StringComparison.OrdinalIgnoreCase)) { Warn($"{db} is the development database (used to try changes before they go live). It is kept."); return; }
        if (!TypedConfirm($"Archive the unused database {db}?\n\n" +
            "• a final backup is taken first (if the database can be read)\n• the database is taken out of SQL Server, so it no longer uses memory\n" +
            "• its files are moved to an archive folder in " + _inst.BackupFolder + " – they can be attached again later\n" +
            "• no service uses it; the live system is not touched\n\nType the database name to continue:", db)) return;
        var stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss");
        await Busy($"Archive {db}", async log =>
        {
            await using var c = new SqlConnection(Cs(_inst.ConnectionString, 15, "master"));
            await c.OpenAsync();
            async Task Run(string sql, params (string, object)[] ps)
            {
                await using var cmd = c.CreateCommand(); cmd.CommandTimeout = 3600; cmd.CommandText = sql;
                foreach (var (n, v) in ps) cmd.Parameters.AddWithValue(n, v);
                await cmd.ExecuteNonQueryAsync();
            }
            string? state;
            await using (var cmd = c.CreateCommand()) { cmd.CommandText = "SELECT state_desc FROM sys.databases WHERE name=@n"; cmd.Parameters.AddWithValue("@n", db); state = (string?)await cmd.ExecuteScalarAsync(); }
            if (state == null) { log($"{db} does not exist any more."); return; }
            var files = new List<string>();
            await using (var cmd = c.CreateCommand())
            {
                cmd.CommandText = "SELECT physical_name FROM sys.master_files WHERE database_id=DB_ID(@n)"; cmd.Parameters.AddWithValue("@n", db);
                await using var r = await cmd.ExecuteReaderAsync(); while (await r.ReadAsync()) files.Add(r.GetString(0));
            }
            Directory.CreateDirectory(_inst.BackupFolder);
            var q = "[" + db.Replace("]", "]]") + "]";
            if (state == "ONLINE")
            {
                var bak = Path.Combine(_inst.BackupFolder, $"{db}_final_before_archive_{stamp}.bak");
                log($"Final backup → {bak}");
                await Run("BACKUP DATABASE @db TO DISK=@p WITH COPY_ONLY, INIT, CHECKSUM", ("@db", db), ("@p", bak));
                log($"  written ({new FileInfo(bak).Length / 1024d / 1024:0.0} MB)");
                await Run($"ALTER DATABASE {q} SET OFFLINE WITH ROLLBACK IMMEDIATE");
            }
            else
            {
                log($"{db} is {state.Replace('_', ' ')} – it cannot be read, so no backup is possible; its files are archived as they are.");
                if (state != "OFFLINE") await Run($"ALTER DATABASE {q} SET OFFLINE WITH ROLLBACK IMMEDIATE");
            }
            log("Taking it out of SQL Server (its files are kept) …");
            await Run($"DROP DATABASE {q}");   // an OFFLINE database keeps its files on disk
            var archive = Path.Combine(_inst.BackupFolder, $"old-databases_{stamp}");
            Directory.CreateDirectory(archive);
            foreach (var f in files)
            {
                try { File.Move(f, Path.Combine(archive, Path.GetFileName(f))); log($"  moved {f}"); }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException) { log($"  could not move {f} ({e.Message}) – it stays where it is"); }
            }
            File.WriteAllText(Path.Combine(archive, "READ-ME.txt"),
                $"Database {db} was archived on {DateTime.Now:yyyy-MM-dd HH:mm} by {Environment.UserDomainName}\\{Environment.UserName} (SPAR Server Manager).{Environment.NewLine}" +
                $"No SPAR service used it. Its files are in this folder" + (state == "ONLINE" ? $"; a final backup is {db}_final_before_archive_{stamp}.bak in {_inst.BackupFolder}" : "") + $".{Environment.NewLine}{Environment.NewLine}" +
                $"To use it again: SQL Server Management Studio > Databases > Attach > choose the .mdf file in this folder.{Environment.NewLine}" +
                $"The files contain personal data – keep them safe, and delete them only when the data retention period allows it.{Environment.NewLine}");
            WriteActivity($"Archived unused database {db} to {archive}");
            log($"{db} is archived in {archive}.");
        });
        await LoadDatabasesAsync();
    }

    /// <summary>Runs Fresh-Start-All.ps1: both systems start again empty, each on its own new database; the old ones are archived.</summary>
    private async Task FreshStartAsync()
    {
        if (Cur.Test) { Warn("Fresh start is for the live system. The test site is reset inside the site itself (Administration › reset to sample data), or with Install / Update and 'Copy the live data'."); return; }
        var script = _inst.PackageDir == null ? null : Path.Combine(_inst.PackageDir, "Fresh-Start-All.ps1");
        if (script == null || !File.Exists(script)) { Warn("Fresh-Start-All.ps1 was not found next to SPAR-Manager.exe. Use the package built on 23 Oct 2026 or later."); return; }
        if (!TypedConfirm("FRESH START for the corporate system AND the SaveMor Partner Portal?\n\n" +
            "• both start again EMPTY, each on its own new database (SPAR_Lifecycle for the corporate system, SaveMor_Helpdesk for the helpdesk): all users, employees, assets, tickets and stores are gone from the systems\n" +
            "• the old databases are taken out of SQL Server; their files are moved to an archive folder in the Backups folder (not destroyed)\n" +
            "• the SaveMor helpdesk data has NO backup – only that archive folder keeps it\n" +
            "• the test site and the development database are not touched\n\nType FRESH START to continue.", "FRESH START")) return;
        var output = new StringBuilder();
        var ok = await RunPowerShell("Fresh start", $"& '{script.Replace("'", "''")}'", confirm: null, null, output);
        _inst = Installation.Detect(); FillFromInstallation();
        _lastDbCheck = _lastExtraCheck = DateTime.MinValue;
        await LoadDatabasesAsync();
        if (!ok) { Warn("The fresh start stopped – read the Log tab."); return; }
        var keys = string.Join("\n", output.ToString().Split('\n').Select(l => l.Trim()).Where(l => l.Contains("setup key:")));
        MessageBox.Show(this, "The corporate system now runs on the new empty database SPAR_Lifecycle and the Partner Portal on its own new database SaveMor_Helpdesk.\n\n" + keys + "\n\nOpen each website, choose First-time setup and enter its key (corporate: choose 'Clean start').", Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
    }

    private async Task CheckDbAsync()
    {
        if (_inst.ConnectionString == null) return;
        await Busy("Health check", async log =>
        {
            await using var c = new SqlConnection(Cs(_inst.ConnectionString, 15, "master"));
            await c.OpenAsync();
            foreach (var db in CorporateDatabases())
            {
                log($"{db}: checking …");
                try
                {
                    await using var cmd = c.CreateCommand(); cmd.CommandTimeout = 3600;
                    cmd.CommandText = $"DBCC CHECKDB([{db.Replace("]", "]]")}]) WITH NO_INFOMSGS";
                    await cmd.ExecuteNonQueryAsync();
                    log($"{db}: no problems found.");
                }
                catch (SqlException e) { log($"{db}: PROBLEM – {e.Message}"); }
            }
        });
        await LoadDatabasesAsync();
    }
}
