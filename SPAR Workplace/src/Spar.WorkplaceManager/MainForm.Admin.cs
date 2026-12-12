using System.Diagnostics;
using System.Security.Cryptography;
using System.ServiceProcess;
using System.Text;
using Npgsql;

namespace Spar.WorkplaceManager;

/// <summary>
/// Administrator tools: the extended status (users, version, other site, memory), user accounts and password reset,
/// database dumps (back up, export, restore) and database health (maintenance and checks) – PostgreSQL edition.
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

    // ---- backup and restore
    private readonly ListView _bakList = new() { View = View.Details, FullRowSelect = true, MultiSelect = false, HideSelection = false, Height = 300, Dock = DockStyle.Top, Font = new Font("Segoe UI", 9.5f), GridLines = true };
    private readonly Button _bakAll = BigButton("Back up now"), _bakExport = SmallButton("Export selected…"), _bakRestore = SmallButton("Restore selected…"), _bakImport = SmallButton("Restore from a file…"), _bakRefresh = SmallButton("Refresh"), _bakOpen = SmallButton("Open folder");
    private readonly Label _bakNote = Note("");
    private TabPage _bakTab = null!;

    // ---- database health
    private readonly ListView _dbList = new() { View = View.Details, FullRowSelect = true, MultiSelect = false, HideSelection = false, Height = 170, Dock = DockStyle.Top, Font = new Font("Segoe UI", 9.5f), GridLines = true };
    private readonly Button _maint = BigButton("Maintenance (VACUUM ANALYZE)"), _check = SmallButton("Health check"), _dbRefresh = SmallButton("Refresh"),
        _archive = SmallButton("Archive unused database…");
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
        var intro = Note("Database dumps (pg_dump) of the site chosen at the top: take one with one click, copy one to a USB disk or the NAS, " +
                         "or put one back. Before a restore the current database is dumped first, so a restore can itself be undone. " +
                         "The service also writes a dump every day, and the system keeps its own in-app backups (Administration › Backups).");
        intro.Dock = DockStyle.Top; intro.MaximumSize = new Size(880, 0); intro.Margin = Padding.Empty;
        foreach (var (h, w) in new[] { ("Dump file", 430), ("Database", 210), ("Taken", 140), ("Size", 80) }) _bakList.Columns.Add(h, w);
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
        var intro = Note("The SPAR Workplace databases on this PostgreSQL server, with their size, open connections and newest dump. " +
                         "Maintenance (VACUUM ANALYZE) frees space left by old row versions and refreshes the statistics PostgreSQL uses to plan queries – " +
                         "safe while people work. Health check looks for problems PostgreSQL has recorded (checksum failures, deadlocks) and checks the system's tables. Nothing is deleted.");
        intro.Dock = DockStyle.Top; intro.MaximumSize = new Size(880, 0); intro.Margin = Padding.Empty;
        foreach (var (h, w) in new[] { ("Database", 230), ("Used by", 210), ("Size", 90), ("Connections", 90), ("Newest dump", 140), ("Owner", 140) }) _dbList.Columns.Add(h, w);
        var buttons = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, WrapContents = true, Padding = new Padding(0, 10, 0, 0) };
        buttons.Controls.AddRange([_maint, _check, _dbRefresh, _archive]);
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
        _bakRestore.Click += async (_, _) => { if (_bakList.SelectedItems.Count > 0) await RestoreAsync((string)_bakList.SelectedItems[0].Tag!); else Warn("Select a dump in the list first."); };
        _bakImport.Click += async (_, _) =>
        {
            using var d = new OpenFileDialog { Filter = "PostgreSQL dump (*.dump)|*.dump", Title = "Choose the dump to restore" };
            if (d.ShowDialog(this) == DialogResult.OK) await RestoreAsync(d.FileName);
        };
        _bakOpen.Click += (_, _) => { Directory.CreateDirectory(Cur.BackupFolder); Process.Start("explorer.exe", Cur.BackupFolder); };
        _bakRefresh.Click += (_, _) => LoadBackups();
        _maint.Click += async (_, _) => await MaintenanceAsync();
        _check.Click += async (_, _) => await CheckDbAsync();
        _dbRefresh.Click += async (_, _) => await LoadDatabasesAsync();
        _archive.Click += async (_, _) => await ArchiveUnusedAsync();
        FillSystems();
    }

    private void FillSystems()
    {
        _userSystem.Items.Clear();
        var c = Cur;
        if (c.ConnectionString != null) _userSystem.Items.Add($"{(c.Test ? "SPAR Workplace TEST site" : "SPAR Workplace (live)")} – {c.Database}");
        if (_userSystem.Items.Count > 0) _userSystem.SelectedIndex = 0;
    }

    /// <summary>Every SPAR Workplace database with the site that uses it.</summary>
    private Dictionary<string, string> DatabaseUsers()
    {
        var d = new Dictionary<string, string>(StringComparer.Ordinal);
        if (_inst.Live.Database is { } l) d[l] = "live system";
        if (_inst.Test.Database is { } t) d[t] = d.TryGetValue(t, out var w) ? w + " + test site" : "test site";
        return d;
    }
    /// <summary>Connection used for server-wide work: the live site's login (or the test site's when only that exists).</summary>
    private string? ServerCs => _inst.Live.ConnectionString ?? _inst.Test.ConnectionString;

    // ================================================================= extended status

    private async Task RefreshExtraStatusAsync()
    {
        try
        {
            var ci = new Microsoft.VisualBasic.Devices.ComputerInfo();
            double free = ci.AvailablePhysicalMemory / 1024d / 1024 / 1024, total = ci.TotalPhysicalMemory / 1024d / 1024 / 1024;
            var low = free < 1.0;
            Set(_mem, $"{free:0.0} GB free of {total:0.0} GB" + (low ? " – LOW: close programs that are not needed" : ""), low ? Red : free < 2 ? Amber : Green);
        }
        catch (Exception e) { Set(_mem, "Unknown (" + Short(e.Message) + ")", Muted); }

        var other = Cur.Test ? _inst.Live : _inst.Test;
        await ServiceLineAsync(_testLine, other, other.Test ? "Test site: not installed (choose Test site at the top, then Install / Update)" : "Live system: not installed", other.Test ? "Test site" : "Live system");

        if (DateTime.Now - _lastVersionCheck > TimeSpan.FromSeconds(60)) { _lastVersionCheck = DateTime.Now; Set(_version, VersionText(out var color), color); }

        if (DateTime.Now - _lastExtraCheck < TimeSpan.FromSeconds(30)) return;
        _lastExtraCheck = DateTime.Now;
        var site = Cur;
        if (site.ConnectionString == null) { Set(_users, "—", Muted); return; }
        try
        {
            await using var c = await Pg.OpenAsync(site.ConnectionString, 5);
            var n = Convert.ToInt64(await Pg.ScalarAsync(c, "SELECT count(*) FROM records WHERE collection = 'users' AND NOT is_deleted AND data->>'status' = 'ACTIVE'"));
            var a = Convert.ToInt64(await Pg.ScalarAsync(c, """
                SELECT count(DISTINCT a.data->>'userId') FROM records a
                  JOIN records r ON r.collection = 'systemRoles' AND r.id = a.data->>'roleId' AND NOT r.is_deleted
                 WHERE a.collection = 'userRoleAssignments' AND NOT a.is_deleted AND coalesce(a.data->>'status', 'ACTIVE') = 'ACTIVE'
                   AND (r.data->>'name' ILIKE '%admin%' OR r.data->>'code' ILIKE '%ADMIN%')
                """));
            Set(_users, $"{n} active user(s), {a} with an administrator role", Green);
        }
        catch (Exception e) when (e is NpgsqlException or InvalidOperationException) { Set(_users, "Unknown – " + Short(e.Message), Muted); }
    }

    private async Task ServiceLineAsync(Label l, Installation.Site site, string missing, string name)
    {
        if (!site.Installed) { Set(l, missing, Muted); return; }
        name += ": ";
        ServiceControllerStatus? st = null;
        try { using var sc = new ServiceController(site.Service); st = sc.Status; } catch (InvalidOperationException) { }
        if (st != ServiceControllerStatus.Running) { Set(l, $"{name}{st?.ToString() ?? "Not found"} – {site.Service}, http://localhost:{site.HttpPort}/", st == null ? Muted : Red); return; }
        try
        {
            using var res = await _http.GetAsync($"http://localhost:{site.HttpPort}/api/status");
            var ok = (int)res.StatusCode < 500;
            Set(l, $"{name}Running – http://localhost:{site.HttpPort}/" + (ok ? " responding" : $" not responding ({(int)res.StatusCode})") + (site.Database != null ? $" · database {site.Database}" : ""), ok ? Green : Red);
        }
        catch (Exception e) { Set(l, $"{name}Running – http://localhost:{site.HttpPort}/ not responding ({Short(e.Message)})", Red); }
    }

    private string VersionText(out Color color)
    {
        color = Muted;
        if (!Cur.Installed) return "—";
        var installed = Path.Combine(Cur.Dir!, "Spar.Workplace.dll");
        if (!File.Exists(installed)) return "Unknown";
        var built = File.GetLastWriteTime(installed);
        var pkg = _inst.PackageDir == null ? null : Path.Combine(_inst.PackageDir, "app", "Spar.Workplace.dll");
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

    private async Task LoadUsersAsync()
    {
        var cs = Cur.ConnectionString;
        _userList.Items.Clear(); _userRows = [];
        if (cs == null) { _usersNote.Text = "SPAR Workplace is not installed on this computer (or its settings cannot be read – start the manager as administrator)."; _usersNote.ForeColor = Red; return; }
        _usersNote.Text = "Loading…"; _usersNote.ForeColor = Muted;
        try
        {
            await using var c = await Pg.OpenAsync(cs, 8);
            await using var cmd = new NpgsqlCommand("""
                SELECT u.id, u.data->>'code', u.data->>'name', u.data->>'status',
                       (SELECT string_agg(r.data->>'name', ', ' ORDER BY r.data->>'name') FROM records a
                          JOIN records r ON r.collection = 'systemRoles' AND r.id = a.data->>'roleId'
                         WHERE a.collection = 'userRoleAssignments' AND NOT a.is_deleted AND a.data->>'userId' = u.id
                           AND coalesce(a.data->>'status', 'ACTIVE') = 'ACTIVE'),
                       s.data->>'lastSignIn', s.data->>'lockedUntil', c.must_change, c.user_id IS NOT NULL
                  FROM records u
                  LEFT JOIN records s ON s.collection = 'authState' AND s.id = 'AUS-' || u.id
                  LEFT JOIN credentials c ON c.user_id = u.id
                 WHERE u.collection = 'users' AND NOT u.is_deleted
                 ORDER BY u.data->>'name'
                """, c) { CommandTimeout = 30 };
            await using var r = await cmd.ExecuteReaderAsync();
            string S(int i) => r.IsDBNull(i) ? "" : r.GetValue(i).ToString()!;
            while (await r.ReadAsync())
            {
                var must = !r.IsDBNull(7) && r.GetBoolean(7); var hasPw = r.GetBoolean(8);
                var notes = new List<string>();
                if (DateTime.TryParse(S(6), null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var lu) && lu > DateTime.UtcNow) notes.Add($"LOCKED until {lu.ToLocalTime():HH:mm}");
                if (!hasPw) notes.Add("no password yet");
                if (must) notes.Add("must change password");
                var lastText = DateTime.TryParse(S(5), null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var ls) ? ls.ToLocalTime().ToString("yyyy-MM-dd HH:mm") : "never";
                _userRows.Add(new UserRow(S(0), S(1), S(2), S(4), S(3), lastText, string.Join(", ", notes)));
            }
            ShowUsers();
            _usersNote.Text = $"{_userRows.Count} account(s). Select a person and click Reset password (or double-click). They get a temporary password and must choose their own when they sign in; a lockout ends at once.";
        }
        catch (Exception e) when (e is NpgsqlException or InvalidOperationException)
        {
            _usersNote.Text = "Cannot read the accounts: " + Short(e.Message) + " – check that PostgreSQL is running (status above).";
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
        var site = Cur;
        if (site.ConnectionString == null || _userList.SelectedItems.Count == 0) { Warn("Select a person in the list first."); return; }
        var u = (UserRow)_userList.SelectedItems[0].Tag!;
        var pw = PromptPassword(u, 10);
        if (pw == null) return;
        await Busy($"Reset password for {u.UserName} ({site.Label})", async log =>
        {
            // the same PBKDF2-SHA256 format as the server (Security/Credentials.cs): 310 000 iterations, 16-byte salt, 32-byte key
            var salt = RandomNumberGenerator.GetBytes(16);
            var hash = Convert.ToBase64String(Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(pw), salt, 310_000, HashAlgorithmName.SHA256, 32));
            await using var c = await Pg.OpenAsync(site.ConnectionString, 10);
            await using var tx = await c.BeginTransactionAsync();
            await using (var cmd = new NpgsqlCommand("""
                INSERT INTO credentials (user_id, hash, salt, iterations, must_change, set_at) VALUES (@id, @h, @s, 310000, true, now())
                ON CONFLICT (user_id) DO UPDATE SET hash = EXCLUDED.hash, salt = EXCLUDED.salt, iterations = EXCLUDED.iterations, must_change = true, set_at = now()
                """, c, tx))
            {
                cmd.Parameters.AddWithValue("id", u.Key); cmd.Parameters.AddWithValue("h", hash); cmd.Parameters.AddWithValue("s", Convert.ToBase64String(salt));
                await cmd.ExecuteNonQueryAsync();
            }
            // end a lockout at once: the server reads the sign-in state from the authState record
            await using (var cmd = new NpgsqlCommand("""
                UPDATE records SET data = jsonb_set(jsonb_set(data, '{lockedUntil}', '""'), '{failures}', '0')
                 WHERE collection = 'authState' AND id = 'AUS-' || @id AND coalesce(data->>'lockedUntil', '') <> ''
                """, c, tx))
            { cmd.Parameters.AddWithValue("id", u.Key); await cmd.ExecuteNonQueryAsync(); }
            await tx.CommitAsync();
            WriteActivity($"{site.Label}: password reset for {u.UserName} ({u.Name})");
            log($"A temporary password is set for {u.UserName}; it is copied to the clipboard. Give it to the person – they must choose their own password when they sign in.");
            log("If the person was locked out, restart the service once so the website forgets the lockout it holds in memory (Restart above).");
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
            var dir = Path.Combine(Cur.Dir ?? _inst.Live.Dir ?? AppContext.BaseDirectory, "App_Data");
            Directory.CreateDirectory(dir);
            File.AppendAllText(Path.Combine(dir, "manager-activity.log"), $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  {Environment.UserDomainName}\\{Environment.UserName}  {what}{Environment.NewLine}");
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    // ================================================================= dumps: back up, export, restore

    private void LoadBackups()
    {
        _bakList.BeginUpdate(); _bakList.Items.Clear();
        try
        {
            var site = Cur;
            var folder = site.BackupFolder;
            var files = Directory.Exists(folder)
                ? new DirectoryInfo(folder).GetFiles("*.dump").OrderByDescending(f => f.LastWriteTime).Take(300).ToList()
                : [];
            foreach (var f in files)
            {
                var db = System.Text.RegularExpressions.Regex.Match(f.Name, @"^(.+?)_(before_.+_|final_.+_)?\d{8}_\d{6}\.dump$") is { Success: true } m ? m.Groups[1].Value : "?";
                _bakList.Items.Add(new ListViewItem([f.Name, db, f.LastWriteTime.ToString("yyyy-MM-dd HH:mm"), $"{f.Length / 1024d / 1024:0.0} MB"]) { Tag = f.FullName });
            }
            _bakNote.Text = files.Count == 0 ? $"No dumps of the {site.Label} yet in {folder}." : $"{files.Count} dump file(s) of the {site.Label} in {folder}. Keep a copy away from this PC too (Export selected…).";
            _bakNote.ForeColor = Muted;
        }
        catch (Exception e) { _bakNote.Text = "Cannot read the dumps folder: " + e.Message; _bakNote.ForeColor = Red; }
        _bakList.EndUpdate();
    }

    private void ExportBackup()
    {
        if (_bakList.SelectedItems.Count == 0) { Warn("Select a dump in the list first."); return; }
        var src = (string)_bakList.SelectedItems[0].Tag!;
        using var d = new SaveFileDialog { FileName = Path.GetFileName(src), Filter = "PostgreSQL dump (*.dump)|*.dump", Title = "Copy the dump to (e.g. a USB disk or the NAS)" };
        if (d.ShowDialog(this) != DialogResult.OK) return;
        try { File.Copy(src, d.FileName, true); WriteActivity($"Exported dump {Path.GetFileName(src)} to {d.FileName}"); MessageBox.Show(this, "Copied to\n" + d.FileName + "\n\nKeep it somewhere safe – it contains personal data.", Text, MessageBoxButtons.OK, MessageBoxIcon.Information); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Warn("The copy failed: " + e.Message); }
    }

    /// <summary>
    /// Puts a dump back into the database of the site chosen at the top: a safety dump of the current database first,
    /// the service stopped, pg_restore in ONE transaction (any error leaves the database exactly as it was), service started.
    /// </summary>
    private async Task RestoreAsync(string file)
    {
        var site = Cur;
        if (site.ConnectionString == null || site.Database == null) return;
        var target = site.Database;
        var fromDb = await Pg.DumpDatabaseAsync(_inst, file);
        if (fromDb == null) { Warn("This file is not a PostgreSQL dump made with pg_dump (custom format), or pg_restore was not found."); return; }
        var other = !string.Equals(fromDb, target, StringComparison.Ordinal);
        if (!TypedConfirm($"Restore {Path.GetFileName(file)} into the {site.Label.ToUpperInvariant()} database {target}?\n\n" +
                          (other ? $"Note: this dump was taken from {fromDb}.\n" : "") +
                          $"Everything changed in {target} since that dump will be replaced. First a safety dump of the current {target} is taken, " +
                          $"so this can be undone.\nThe service {site.Service} stops meanwhile.\n\nType RESTORE to continue.", "RESTORE")) return;
        await Busy($"Restore {target} from {Path.GetFileName(file)}", async log =>
        {
            log($"Safety dump of the current {target} …");
            var safety = await Pg.DumpAsync(_inst, site.ConnectionString, site.BackupFolder, $"{target}_before_restore", log);
            log($"  {safety}");
            await StopServiceAsync(site.Service, log);
            try
            {
                log("Restoring (one transaction) …");
                var (code, errors) = await Pg.ToolAsync(_inst.PgRestore!, site.ConnectionString,
                    ["--clean", "--if-exists", "--no-owner", "--no-privileges", "--single-transaction", "--exit-on-error", file], log, target);
                if (code != 0) throw new InvalidOperationException("pg_restore failed – the database was not changed: " + errors);
                WriteActivity($"Restored {target} from {file}");
                log($"{target} is restored from {Path.GetFileName(file)}.");
            }
            finally { await StartServiceAsync(site.Service, log); }
            if (!site.Test) log("Users should refresh their browser (F5). Changes made after the dump was taken are not in the system any more.");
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
        var cs = ServerCs;
        if (cs == null) { _healthNote.Text = "SPAR Workplace settings could not be read – start the manager as administrator."; _healthNote.ForeColor = Red; return; }
        var users = DatabaseUsers();
        try
        {
            await using var c = await Pg.OpenAsync(cs, 8, "postgres");
            await using var cmd = new NpgsqlCommand("""
                SELECT d.datname, pg_database_size(d.datname), (SELECT count(*) FROM pg_stat_activity a WHERE a.datname = d.datname), pg_get_userbyid(d.datdba)
                  FROM pg_database d WHERE d.datname ILIKE 'SPARWorkplace%' AND NOT d.datistemplate ORDER BY d.datname
                """, c);
            await using var r = await cmd.ExecuteReaderAsync();
            var n = 0;
            while (await r.ReadAsync())
            {
                var name = r.GetString(0); n++;
                var dump = NewestDump(name);
                var it = new ListViewItem([name, users.TryGetValue(name, out var u) ? u : "not used by any SPAR Workplace service", $"{r.GetInt64(1) / 1024d / 1024:0.0} MB",
                    r.GetInt64(2).ToString(), dump?.ToString("yyyy-MM-dd HH:mm") ?? "none", r.GetString(3)]) { Tag = name };
                if (!users.ContainsKey(name)) it.ForeColor = Muted;
                _dbList.Items.Add(it);
            }
            _healthNote.Text = n == 0 ? "No SPAR Workplace database found on this server yet." : $"{n} database(s). Run Maintenance now and then (e.g. monthly), and Health check after a power cut or a full disk.";
            _healthNote.ForeColor = Muted;
        }
        catch (Exception e) when (e is NpgsqlException or InvalidOperationException) { _healthNote.Text = "Cannot reach PostgreSQL: " + Short(e.Message); _healthNote.ForeColor = Red; }
    }

    private DateTime? NewestDump(string db)
    {
        foreach (var s in new[] { _inst.Live, _inst.Test })
            if (s.Database == db && Directory.Exists(s.BackupFolder))
                return new DirectoryInfo(s.BackupFolder).GetFiles(db + "_*.dump").Select(f => (DateTime?)f.LastWriteTime).DefaultIfEmpty(null).Max();
        return null;
    }

    /// <summary>VACUUM (ANALYZE) on the system's tables of the chosen site – safe while people work.</summary>
    private async Task MaintenanceAsync()
    {
        var site = Cur;
        if (site.ConnectionString == null) return;
        if (!Confirm($"Run maintenance on {site.Database} ({site.Label})?\n\nVACUUM ANALYZE frees space left by old row versions and refreshes the planner statistics. It is safe while people work and changes no data.")) return;
        await Busy($"Maintenance of {site.Database}", async log =>
        {
            await using var c = await Pg.OpenAsync(site.ConnectionString, 15);
            var before = Convert.ToInt64(await Pg.ScalarAsync(c, "SELECT pg_database_size(current_database())"));
            foreach (var t in new[] { "records", "record_history", "credentials", "sessions", "files", "backups", "outbound_messages", "system_info", "push_devices" })
            {
                log($"VACUUM (ANALYZE) {t} …");
                await Pg.ExecAsync(c, $"VACUUM (ANALYZE) {t}", 3600);
            }
            // expired sign-in sessions are no use to anyone
            await using (var cmd = new NpgsqlCommand("DELETE FROM sessions WHERE expires_at < now() - interval '1 day'", c))
            { var gone = await cmd.ExecuteNonQueryAsync(); if (gone > 0) log($"Removed {gone} expired session(s)."); }
            var after = Convert.ToInt64(await Pg.ScalarAsync(c, "SELECT pg_database_size(current_database())"));
            WriteActivity($"Maintenance of {site.Database}");
            log($"Done. Database size {before / 1024d / 1024:0.0} MB → {after / 1024d / 1024:0.0} MB (space is reused inside the database; the file shrinks only with VACUUM FULL, which is not needed).");
        });
        await LoadDatabasesAsync();
    }

    /// <summary>Looks for problems PostgreSQL has recorded and checks the system's own tables.</summary>
    private async Task CheckDbAsync()
    {
        var site = Cur;
        if (site.ConnectionString == null) return;
        await Busy($"Health check of {site.Database}", async log =>
        {
            await using var c = await Pg.OpenAsync(site.ConnectionString, 15);
            var problems = 0;
            log($"PostgreSQL {c.PostgreSqlVersion}, database {site.Database}.");
            await using (var cmd = new NpgsqlCommand("SELECT coalesce(checksum_failures, 0), deadlocks, conflicts, temp_bytes, stats_reset FROM pg_stat_database WHERE datname = current_database()", c))
            await using (var r = await cmd.ExecuteReaderAsync())
                if (await r.ReadAsync())
                {
                    var cf = r.GetInt64(0); var dl = r.GetInt64(1);
                    if (cf > 0) { problems++; log($"PROBLEM: {cf} data checksum failure(s) recorded – the disk may be failing. Take a dump now and check the disk."); }
                    log(dl > 0 ? $"Note: {dl} deadlock(s) since the statistics were reset – usually harmless (the system retries)." : "No deadlocks recorded.");
                }
            var required = new[] { "records", "record_history", "credentials", "sessions", "files", "backups", "outbound_messages", "system_info", "push_devices" };
            var have = new HashSet<string>();
            await using (var cmd = new NpgsqlCommand("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'", c))
            await using (var r = await cmd.ExecuteReaderAsync()) while (await r.ReadAsync()) have.Add(r.GetString(0));
            var missing = required.Where(t => !have.Contains(t)).ToList();
            if (missing.Count > 0) { problems++; log("PROBLEM: missing table(s) " + string.Join(", ", missing) + " – restart the service (it creates them) or restore a dump."); }
            else log("All system tables are present.");
            var recs = Convert.ToInt64(await Pg.ScalarAsync(c, "SELECT count(*) FROM records"));
            var orphan = Convert.ToInt64(await Pg.ScalarAsync(c, "SELECT count(*) FROM records r WHERE NOT EXISTS (SELECT 1 FROM record_history h WHERE h.collection = r.collection AND h.id = r.id)"));
            var badJson = Convert.ToInt64(await Pg.ScalarAsync(c, "SELECT count(*) FROM records WHERE NOT is_deleted AND (data IS NULL OR jsonb_typeof(data) <> 'object')"));
            log($"{recs:N0} records.");
            if (orphan > 0) log($"Note: {orphan} record(s) have no change history (normal for data loaded before the history existed).");
            if (badJson > 0) { problems++; log($"PROBLEM: {badJson} live record(s) are empty or not a JSON object."); }
            var dead = Convert.ToInt64(await Pg.ScalarAsync(c, "SELECT coalesce(sum(n_dead_tup), 0) FROM pg_stat_user_tables"));
            if (dead > 100_000) log($"Tip: {dead:N0} old row versions waiting – run Maintenance.");
            WriteActivity($"Health check of {site.Database}: " + (problems == 0 ? "OK" : problems + " problem(s)"));
            log(problems == 0 ? "No problems found." : $"{problems} problem(s) found – see above.");
        });
    }

    /// <summary>
    /// Removes an old SPAR Workplace database that no service uses any more: a final dump first, then DROP DATABASE.
    /// The dump stays in the dumps folder, so the database can be brought back with pg_restore.
    /// </summary>
    private async Task ArchiveUnusedAsync()
    {
        var cs = ServerCs;
        if (cs == null) return;
        if (_dbList.SelectedItems.Count == 0) { Warn("Select the old database in the list first."); return; }
        var db = (string)_dbList.SelectedItems[0].Tag!;
        if (DatabaseUsers().TryGetValue(db, out var who)) { Warn($"{db} is used by the {who}. Only a database that no service uses can be archived."); return; }
        if (db.Contains("Dev", StringComparison.OrdinalIgnoreCase)) { Warn($"{db} is a development database (used to try changes before they go live). It is kept."); return; }
        var folder = _inst.Live.Installed ? _inst.Live.BackupFolder : _inst.Test.BackupFolder;
        if (!TypedConfirm($"Archive the unused database {db}?\n\n• a final dump is written to {folder} first\n• then the database is removed from PostgreSQL (it can be brought back from that dump)\n" +
                          "• no service uses it; the live system is not touched\n\nType the database name to continue:", db)) return;
        await Busy($"Archive {db}", async log =>
        {
            var file = await Pg.DumpAsync(_inst, Pg.Cs(cs, 15, db), folder, $"{db}_final_before_archive", log);
            log($"Final dump: {file} ({new FileInfo(file).Length / 1024d / 1024:0.0} MB)");
            await using var c = await Pg.OpenAsync(cs, 15, "postgres");
            await Pg.ExecAsync(c, $"DROP DATABASE {Pg.Ident(db)} WITH (FORCE)", 600);
            File.WriteAllText(Path.Combine(folder, $"{db}_ARCHIVED_READ-ME.txt"),
                $"Database {db} was archived on {DateTime.Now:yyyy-MM-dd HH:mm} by {Environment.UserDomainName}\\{Environment.UserName} (SPAR Workplace Server Manager).{Environment.NewLine}" +
                $"No SPAR Workplace service used it. Its final dump is {Path.GetFileName(file)} in this folder.{Environment.NewLine}{Environment.NewLine}" +
                $"To use it again: createdb {db}  then  pg_restore --no-owner -d {db} {Path.GetFileName(file)}{Environment.NewLine}" +
                $"The dump contains personal data – keep it safe, and delete it only when the data retention period allows it.{Environment.NewLine}");
            WriteActivity($"Archived unused database {db} (final dump {file})");
            log($"{db} is archived.");
        });
        await LoadDatabasesAsync();
    }
}
