using System.Diagnostics;
using System.Security.Cryptography;
using System.ServiceProcess;
using System.Text;
using Microsoft.Data.SqlClient;

namespace SaveMor.HelpdeskManager;

/// <summary>
/// The helpdesk's data: user accounts and password reset, backup / export / restore of the helpdesk database, and database
/// health (repair, check, give an older installation its own database, tidy the old helpdesk tables out of the corporate database).
/// </summary>
public sealed partial class MainForm
{
    // ---- users and passwords
    private TabPage _usersTab = null!, _bakTab = null!, _dbTab = null!;
    private readonly TextBox _userFind = new() { Width = 280, Font = new Font("Segoe UI", 10f), PlaceholderText = "Search name, user name or organisation" };
    private readonly ListView _userList = new() { View = View.Details, FullRowSelect = true, MultiSelect = false, HideSelection = false, Height = 330, Dock = DockStyle.Top, Font = new Font("Segoe UI", 9.5f), GridLines = true };
    private readonly Button _resetPw = BigButton("Reset password…"), _unlock = SmallButton("Unlock only"), _reloadUsers = SmallButton("Refresh list");
    private readonly Label _usersNote = Note("");
    private List<UserRow> _userRows = [];
    private sealed record UserRow(int Id, string UserName, string Name, string Role, string Org, string Status, string LastSignIn, string Notes, bool Locked);

    // ---- backup and restore
    private readonly ListView _bakList = new() { View = View.Details, FullRowSelect = true, MultiSelect = false, HideSelection = false, Height = 300, Dock = DockStyle.Top, Font = new Font("Segoe UI", 9.5f), GridLines = true };
    private readonly Button _bakNow = BigButton("Back up now"), _bakExport = SmallButton("Export selected…"), _bakRestore = SmallButton("Restore selected…"), _bakImport = SmallButton("Restore from a file…"), _bakRefresh = SmallButton("Refresh"), _bakOpen = SmallButton("Open folder");
    private readonly Label _bakNote = Note("");

    // ---- database
    private readonly ListView _dbList = new() { View = View.Details, FullRowSelect = true, MultiSelect = false, HideSelection = false, Height = 150, Dock = DockStyle.Top, Font = new Font("Segoe UI", 9.5f), GridLines = true };
    private readonly Button _repair = BigButton("Repair database"), _check = SmallButton("Health check (CHECKDB)"), _dbRefresh = SmallButton("Refresh"),
        _moveCheck = SmallButton("Check the move (no changes)"), _move = SmallButton("Move helpdesk to its own database…"), _dropOld = SmallButton("Remove old helpdesk tables from the corporate database…");
    private readonly Label _healthNote = Note(""), _moveNote = Note("");

    // ================================================================= layout

    private TabPage BuildUsersTab()
    {
        var tab = new TabPage("Users and passwords") { Padding = new Padding(14), BackColor = Color.White };
        var top = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, WrapContents = false, Padding = new Padding(0, 0, 0, 8) };
        top.Controls.Add(_userFind); top.Controls.Add(_reloadUsers);
        foreach (var (h, w) in new[] { ("User name", 150), ("Name", 190), ("Role", 140), ("Organisation", 190), ("Status", 85), ("Last sign-in", 125), ("Notes", 200) })
            _userList.Columns.Add(h, w);
        var bottom = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, WrapContents = false, Padding = new Padding(0, 10, 0, 0) };
        bottom.Controls.Add(_resetPw); bottom.Controls.Add(_unlock);
        _usersNote.MaximumSize = new Size(860, 0); _usersNote.Dock = DockStyle.Top;
        tab.Controls.Add(_usersNote); tab.Controls.Add(bottom); tab.Controls.Add(_userList); tab.Controls.Add(top);
        tab.Enter += async (_, _) => { if (_userList.Items.Count == 0) await LoadUsersAsync(); };
        return _usersTab = tab;
    }

    private TabPage BuildBackupTab()
    {
        var tab = new TabPage("Backup and restore") { Padding = new Padding(14), BackColor = Color.White };
        var intro = Note("The helpdesk backs up its own database every day by itself. Here you can take a backup now, copy one to a USB disk or the NAS, " +
                         "or put a backup back. Before a restore the current helpdesk database is backed up first, so a restore can itself be undone. " +
                         "The corporate system's database is not part of this – it has its own backups in SPAR Server Manager.");
        intro.Dock = DockStyle.Top; intro.MaximumSize = new Size(880, 0); intro.Margin = Padding.Empty;
        foreach (var (h, w) in new[] { ("Backup file", 430), ("Database", 210), ("Taken", 140), ("Size", 80) }) _bakList.Columns.Add(h, w);
        var buttons = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, WrapContents = true, Padding = new Padding(0, 10, 0, 0) };
        buttons.Controls.AddRange([_bakNow, _bakExport, _bakRestore, _bakImport, _bakOpen, _bakRefresh]);
        _bakNote.MaximumSize = new Size(880, 0); _bakNote.Dock = DockStyle.Top;
        tab.Controls.Add(_bakNote); tab.Controls.Add(buttons); tab.Controls.Add(_bakList); tab.Controls.Add(new Panel { Dock = DockStyle.Top, Height = 8 }); tab.Controls.Add(intro);
        tab.Enter += (_, _) => LoadBackups();
        return _bakTab = tab;
    }

    private TabPage BuildDatabaseTab()
    {
        var tab = new TabPage("Database") { Padding = new Padding(14), BackColor = Color.White, AutoScroll = true };
        var intro = Note("A database shows 'Recovery Pending' when SQL Server could not open it – on this kind of PC usually because it ran out of memory. " +
                         "Repair brings the helpdesk database back online, stops it closing itself when idle and checks it for damage, then restarts the helpdesk. Nothing is deleted.");
        intro.Dock = DockStyle.Top; intro.MaximumSize = new Size(880, 0); intro.Margin = Padding.Empty;
        foreach (var (h, w) in new[] { ("Database", 250), ("Used by", 230), ("State", 140), ("Auto close", 80), ("Size", 80), ("Last backup", 140) }) _dbList.Columns.Add(h, w);
        var buttons = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, WrapContents = true, Padding = new Padding(0, 10, 0, 0) };
        buttons.Controls.AddRange([_repair, _check, _dbRefresh]);
        _healthNote.MaximumSize = new Size(880, 0); _healthNote.Dock = DockStyle.Top;

        var sep = new Label { Dock = DockStyle.Top, Height = 2, BorderStyle = BorderStyle.Fixed3D, Margin = new Padding(0, 14, 0, 0) };
        var moveTitle = new Label { Text = "Separate the helpdesk from the corporate database", Dock = DockStyle.Top, AutoSize = true, Font = new Font("Segoe UI Semibold", 10.5f), ForeColor = Ink, Padding = new Padding(0, 14, 0, 2) };
        var moveIntro = Note("Installations from before 30 Oct 2026 kept the helpdesk tables inside the corporate system's database. " +
                             "1) Check the move  2) Move helpdesk to its own database (only the helpdesk stops, for about 3 minutes; everything is backed up and counted; it goes back by itself if anything fails)  " +
                             "3) after a few good days: Remove old helpdesk tables from the corporate database (backed up first; the corporate data is not touched).");
        moveIntro.Dock = DockStyle.Top; moveIntro.MaximumSize = new Size(880, 0);
        var moveButtons = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, WrapContents = true, Padding = new Padding(0, 8, 0, 0) };
        moveButtons.Controls.AddRange([_moveCheck, _move, _dropOld]);
        _moveNote.MaximumSize = new Size(880, 0); _moveNote.Dock = DockStyle.Top;

        foreach (var c in new Control[] { _moveNote, moveButtons, moveIntro, moveTitle, sep, _healthNote, buttons, _dbList, new Panel { Dock = DockStyle.Top, Height = 8 }, intro })
            tab.Controls.Add(c);
        tab.Enter += async (_, _) => await LoadDatabasesAsync();
        return _dbTab = tab;
    }

    private void WireDataEvents()
    {
        _userFind.TextChanged += (_, _) => ShowUsers();
        _reloadUsers.Click += async (_, _) => await LoadUsersAsync();
        _resetPw.Click += async (_, _) => await ResetPasswordAsync();
        _userList.DoubleClick += async (_, _) => await ResetPasswordAsync();
        _unlock.Click += async (_, _) => await UnlockAsync();
        _bakNow.Click += async (_, _) => await BackupNowAsync();
        _bakExport.Click += (_, _) => ExportBackup();
        _bakRestore.Click += async (_, _) => { if (_bakList.SelectedItems.Count > 0) await RestoreAsync((string)_bakList.SelectedItems[0].Tag!); else Warn("Select a backup in the list first."); };
        _bakImport.Click += async (_, _) =>
        {
            using var d = new OpenFileDialog { Filter = "SQL Server backup (*.bak)|*.bak", Title = "Choose the helpdesk backup to restore" };
            if (d.ShowDialog(this) == DialogResult.OK) await RestoreAsync(d.FileName);
        };
        _bakOpen.Click += (_, _) => { Directory.CreateDirectory(Cur.BackupFolder); Process.Start("explorer.exe", Cur.BackupFolder); };
        _bakRefresh.Click += (_, _) => LoadBackups();
        _repair.Click += async (_, _) => await RepairAsync();
        _check.Click += async (_, _) => await CheckDbAsync();
        _dbRefresh.Click += async (_, _) => await LoadDatabasesAsync();
        _moveCheck.Click += async (_, _) => await MoveAsync(true);
        _move.Click += async (_, _) => await MoveAsync(false);
        _dropOld.Click += async (_, _) => await DropOldTablesAsync();
    }

    private void UpdateDataEnabled()
    {
        bool db = Cur.ConnectionString != null && !_busy;
        foreach (var b in new[] { _resetPw, _unlock, _reloadUsers, _bakNow, _bakRestore, _bakImport, _repair, _check }) b.Enabled = db;
        bool shared = SharesCorporateDatabase();
        // the move is only for the live helpdesk while it still sits in the corporate database; the tidy-up only after it moved
        _moveCheck.Enabled = _move.Enabled = db && !Cur.Test && shared;
        _dropOld.Enabled = db && !Cur.Test && !shared && _inst.CorporateConnectionString != null;
        _moveNote.Text = Cur.Test ? "The move is for the live helpdesk only (choose Live at the top)."
            : Cur.ConnectionString == null ? ""
            : shared ? $"The live helpdesk still uses the corporate database {Cur.Database}. Click 'Check the move' first."
            : $"The live helpdesk has its own database {Cur.Database}." + (_inst.CorporateDatabase != null ? $" If {_inst.CorporateDatabase} still holds old helpdesk tables, remove them when the helpdesk has worked well for a few days." : "");
        _moveNote.ForeColor = shared && !Cur.Test ? Amber : Muted;
    }

    private bool SharesCorporateDatabase() => Cur.Database != null && string.Equals(Cur.Database, _inst.CorporateDatabase, StringComparison.OrdinalIgnoreCase);

    // ================================================================= users and passwords

    private async Task LoadUsersAsync()
    {
        _userList.Items.Clear(); _userRows = [];
        var c = Cur;
        if (c.ConnectionString == null) { _usersNote.Text = c.Installed ? "The helpdesk settings cannot be read – start the manager as administrator." : "This helpdesk is not installed."; _usersNote.ForeColor = Red; return; }
        _usersNote.Text = "Loading…"; _usersNote.ForeColor = Muted;
        try
        {
            await using var con = new SqlConnection(Cs(c.ConnectionString, 8));
            await con.OpenAsync();
            await using var cmd = con.CreateCommand(); cmd.CommandTimeout = 30;
            cmd.CommandText = """
                SELECT u.Id, u.UserName, u.Name, u.Role, o.Name, u.Status, u.LastSignIn, u.LockedUntil, u.MustChange, CASE WHEN u.PasswordHash IS NULL THEN 0 ELSE 1 END
                FROM hd.Users u JOIN hd.Organisations o ON o.Id=u.OrgId ORDER BY u.Name
                """;
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                var notes = new List<string>();
                var locked = !r.IsDBNull(7) && DateTime.SpecifyKind(r.GetDateTime(7), DateTimeKind.Utc) > DateTime.UtcNow;
                if (locked) notes.Add($"LOCKED until {DateTime.SpecifyKind(r.GetDateTime(7), DateTimeKind.Utc).ToLocalTime():HH:mm}");
                if (r.GetInt32(9) == 0) notes.Add("no password yet");
                if (r.GetBoolean(8)) notes.Add("must change password");
                var last = r.IsDBNull(6) ? "never" : DateTime.SpecifyKind(r.GetDateTime(6), DateTimeKind.Utc).ToLocalTime().ToString("yyyy-MM-dd HH:mm");
                _userRows.Add(new UserRow(r.GetInt32(0), r.GetString(1), r.GetString(2), RoleText(r.GetString(3)), r.GetString(4), r.GetString(5), last, string.Join(", ", notes), locked));
            }
            ShowUsers();
            _usersNote.Text = $"{_userRows.Count} account(s) in {c.Database}. Select a person and click Reset password (or double-click): they get a temporary password and must choose their own when they sign in; a lockout ends at once. " +
                              "Adding people, stores and roles is done in the helpdesk itself (Admin).";
        }
        catch (Exception e) when (e is SqlException or InvalidOperationException)
        {
            _usersNote.Text = "Cannot read the accounts: " + Short(e.Message) + " – if the database is in 'Recovery Pending', use the Database tab first.";
            _usersNote.ForeColor = Red;
        }
    }
    private static string RoleText(string role) => role switch
    {
        "SPAR_ADMIN" => "SPAR IT admin", "SPAR_SUPERVISOR" => "SPAR IT supervisor", "SPAR_AGENT" => "SPAR IT agent",
        "VENDOR_AGENT" => "Vendor agent", "VENDOR_ADMIN" => "Vendor admin", "STORE_ADMIN" => "Store admin", "STORE_USER" => "Store user",
        _ => role,
    };
    private void ShowUsers()
    {
        var q = _userFind.Text.Trim();
        _userList.BeginUpdate(); _userList.Items.Clear();
        foreach (var u in _userRows.Where(u => q.Length == 0 || u.UserName.Contains(q, StringComparison.OrdinalIgnoreCase) || u.Name.Contains(q, StringComparison.OrdinalIgnoreCase) || u.Org.Contains(q, StringComparison.OrdinalIgnoreCase)))
        {
            var it = new ListViewItem([u.UserName, u.Name, u.Role, u.Org, u.Status, u.LastSignIn, u.Notes]) { Tag = u };
            if (u.Locked) it.ForeColor = Red; else if (u.Status is not "ACTIVE") it.ForeColor = Muted;
            _userList.Items.Add(it);
        }
        _userList.EndUpdate();
    }

    private UserRow? SelectedUser()
    {
        if (_userList.SelectedItems.Count == 0) { Warn("Select a person in the list first."); return null; }
        return (UserRow)_userList.SelectedItems[0].Tag!;
    }

    private async Task ResetPasswordAsync()
    {
        var c = Cur;
        if (c.ConnectionString == null || SelectedUser() is not { } u) return;
        var pw = PromptPassword(u, 10);
        if (pw == null) return;
        await Busy($"Reset password for {u.UserName}", async log =>
        {
            var salt = RandomNumberGenerator.GetBytes(16);
            var hash = Convert.ToBase64String(Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(pw), salt, 310_000, HashAlgorithmName.SHA256, 32));
            await using var con = new SqlConnection(Cs(c.ConnectionString, 10));
            await con.OpenAsync();
            await using var cmd = con.CreateCommand(); cmd.CommandTimeout = 30;
            cmd.Parameters.AddWithValue("@id", u.Id); cmd.Parameters.AddWithValue("@h", hash); cmd.Parameters.AddWithValue("@s", Convert.ToBase64String(salt));
            cmd.Parameters.AddWithValue("@who", "Reset in SaveMor Partner Portal Manager by " + Environment.UserDomainName + "\\" + Environment.UserName);
            cmd.CommandText = """
                SET XACT_ABORT ON; BEGIN TRAN;
                UPDATE hd.Users SET PasswordHash=@h, PasswordSalt=@s, PasswordIter=310000, PasswordSetAt=SYSUTCDATETIME(), MustChange=1, FailedCount=0, LockedUntil=NULL,
                  Status=CASE WHEN Status='INVITED' THEN 'ACTIVE' ELSE Status END WHERE Id=@id;
                INSERT hd.Audit(At,UserId,Ip,Action,Entity,EntityId,Details) VALUES(SYSUTCDATETIME(),NULL,'Helpdesk-Manager','PASSWORD_RESET','User',CAST(@id AS NVARCHAR(20)),@who);
                COMMIT;
                """;
            await cmd.ExecuteNonQueryAsync();
            WriteActivity($"Password reset for {u.UserName} ({u.Name})");
            log($"A temporary password is set for {u.UserName}; it is copied to the clipboard. Give it to the person – they must choose their own password when they sign in.");
        });
        await LoadUsersAsync();
        _tabs.SelectedTab = _usersTab;
    }

    private async Task UnlockAsync()
    {
        var c = Cur;
        if (c.ConnectionString == null || SelectedUser() is not { } u) return;
        if (!u.Locked) { MessageBox.Show(this, $"{u.Name} is not locked.", Text); return; }
        if (!Confirm($"Unlock {u.Name} ({u.UserName})? The password stays the same.")) return;
        await Busy($"Unlock {u.UserName}", async log =>
        {
            await using var con = new SqlConnection(Cs(c.ConnectionString, 10));
            await con.OpenAsync();
            await using var cmd = con.CreateCommand();
            cmd.Parameters.AddWithValue("@id", u.Id);
            cmd.Parameters.AddWithValue("@who", "Unlocked in SaveMor Partner Portal Manager by " + Environment.UserDomainName + "\\" + Environment.UserName);
            cmd.CommandText = """
                SET XACT_ABORT ON; BEGIN TRAN;
                UPDATE hd.Users SET FailedCount=0, LockedUntil=NULL WHERE Id=@id;
                INSERT hd.Audit(At,UserId,Ip,Action,Entity,EntityId,Details) VALUES(SYSUTCDATETIME(),NULL,'Helpdesk-Manager','USER_UNLOCK','User',CAST(@id AS NVARCHAR(20)),@who);
                COMMIT;
                """;
            await cmd.ExecuteNonQueryAsync();
            WriteActivity($"Unlocked {u.UserName} ({u.Name})");
            log($"{u.UserName} can sign in again with their own password.");
        });
        await LoadUsersAsync();
        _tabs.SelectedTab = _usersTab;
    }

    /// <summary>Asks for a temporary password; suggests a random one that meets the rules.</summary>
    private string? PromptPassword(UserRow u, int min)
    {
        const string letters = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz", digits = "23456789";
        var sb = new StringBuilder("Hd");
        for (var i = 0; i < 6; i++) sb.Append(letters[RandomNumberGenerator.GetInt32(letters.Length)]);
        for (var i = 0; i < 3; i++) sb.Append(digits[RandomNumberGenerator.GetInt32(digits.Length)]);
        using var f = new Form
        {
            Text = "Reset password", FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterParent,
            MinimizeBox = false, MaximizeBox = false, ClientSize = new Size(470, 200), Font = Font, BackColor = Color.White,
        };
        var l = new Label { Text = $"New temporary password for {u.Name} ({u.UserName})\n{min}+ characters with letters and numbers, not the user name.\nGive it to the person; they choose their own password when they sign in.", AutoSize = true, Location = new Point(16, 14) };
        var t = new TextBox { Text = sb.ToString(), Location = new Point(18, 92), Width = 430, Font = new Font("Consolas", 11f) };
        var ok = new Button { Text = "Set password", DialogResult = DialogResult.OK, Location = new Point(232, 146), Size = new Size(120, 36), BackColor = BrandDark, ForeColor = Color.White, FlatStyle = FlatStyle.Flat };
        var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Location = new Point(360, 146), Size = new Size(88, 36) };
        f.Controls.AddRange([l, t, ok, cancel]);
        f.AcceptButton = ok; f.CancelButton = cancel;
        while (f.ShowDialog(this) == DialogResult.OK)
        {
            var p = t.Text;
            var part = u.UserName.Split('.', '@')[0].ToLowerInvariant();
            if (p.Length >= min && p.Any(char.IsLetter) && p.Any(char.IsDigit) && (part.Length < 3 || !p.ToLowerInvariant().Contains(part)))
            {
                try { Clipboard.SetText(p); } catch (System.Runtime.InteropServices.ExternalException) { }
                return p;
            }
            Warn($"The password must be at least {min} characters, contain letters and numbers, and not include the user name.");
        }
        return null;
    }

    // ================================================================= backup, export, restore

    private void LoadBackups()
    {
        _bakList.BeginUpdate(); _bakList.Items.Clear();
        try
        {
            var c = Cur;
            // helpdesk backups only: the helpdesk databases' own names (and SaveMor_* in general)
            var names = new[] { c.Database, c.DefaultDatabase }.Where(n => !string.IsNullOrEmpty(n)).Select(n => n!).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            var shared = SharesCorporateDatabase();
            var files = Directory.Exists(c.BackupFolder)
                ? new DirectoryInfo(c.BackupFolder).GetFiles("*.bak").Where(f => names.Any(n => f.Name.StartsWith(n + "_", StringComparison.OrdinalIgnoreCase)) || f.Name.StartsWith("SaveMor_", StringComparison.OrdinalIgnoreCase))
                    .OrderByDescending(f => f.LastWriteTime).Take(300).ToList()
                : [];
            foreach (var f in files)
            {
                var db = System.Text.RegularExpressions.Regex.Match(f.Name, @"^(.+?)_(before_.+_)?\d{8}_\d{6}\.bak$") is { Success: true } m ? m.Groups[1].Value : "?";
                _bakList.Items.Add(new ListViewItem([f.Name, db, f.LastWriteTime.ToString("yyyy-MM-dd HH:mm"), $"{f.Length / 1024d / 1024:0.0} MB"]) { Tag = f.FullName });
            }
            _bakNote.Text = (files.Count == 0 ? $"No helpdesk backups yet in {c.BackupFolder}." : $"{files.Count} helpdesk backup file(s) in {c.BackupFolder}. Keep a copy away from this PC too (Export selected…).")
                            + (shared ? $"\nThe helpdesk still shares the corporate database {c.Database}: its backups include the corporate data, and a restore is done in SPAR Server Manager. Move the helpdesk to its own database first (Database tab)." : "");
            _bakNote.ForeColor = shared ? Amber : Muted;
        }
        catch (Exception e) { _bakNote.Text = "Cannot read the backups folder: " + e.Message; _bakNote.ForeColor = Red; }
        _bakList.EndUpdate();
    }

    private async Task BackupNowAsync()
    {
        var c = Cur;
        if (c.ConnectionString == null || c.Database == null) return;
        await Busy($"Back up {c.Database}", async log =>
        {
            var local = HdInstallation.SqlServiceFor(c.SqlInstance) != null;
            if (local) Directory.CreateDirectory(c.BackupFolder);
            var name = $"{c.Database}_{DateTime.Now:yyyyMMdd_HHmmss}.bak";
            var file = local ? Path.Combine(c.BackupFolder, name) : name;
            log(local ? $"Backing up {c.Database} to {file} …" : $"Backing up {c.Database} to {name} in the default backup folder of {c.SqlInstance} …");
            await using var con = new SqlConnection(Cs(c.ConnectionString, 15, "master"));
            await con.OpenAsync();
            await using var cmd = con.CreateCommand(); cmd.CommandTimeout = 3600;
            cmd.CommandText = "BACKUP DATABASE @db TO DISK=@path WITH INIT, CHECKSUM, NAME=@name";
            cmd.Parameters.AddWithValue("@db", c.Database); cmd.Parameters.AddWithValue("@path", file); cmd.Parameters.AddWithValue("@name", "SaveMor helpdesk backup from SaveMor Partner Portal Manager");
            await cmd.ExecuteNonQueryAsync();
            WriteActivity($"Backed up {c.Database} to {file}");
            log(local ? $"Backup written ({new FileInfo(file).Length / 1024d / 1024:0.0} MB). Copy it to another place as well (Backup and restore > Export selected…)." : "Backup written on the SQL Server computer.");
        });
        if (_tabs.SelectedTab == _bakTab) LoadBackups();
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
        var c = Cur;
        if (c.ConnectionString == null || c.Database == null) return;
        if (SharesCorporateDatabase()) { Warn($"The helpdesk still shares the corporate database {c.Database}. Restoring it here would also replace the corporate data, so it is not allowed. Move the helpdesk to its own database first (Database tab)."); return; }
        var target = c.Database;
        string backupDb;
        try
        {
            await using var con = new SqlConnection(Cs(c.ConnectionString, 10, "master"));
            await con.OpenAsync();
            await using var cmd = con.CreateCommand(); cmd.CommandTimeout = 120;
            cmd.CommandText = "RESTORE HEADERONLY FROM DISK=@f"; cmd.Parameters.AddWithValue("@f", file);
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) { Warn("This file holds no backup."); return; }
            backupDb = r["DatabaseName"].ToString()!;
        }
        catch (SqlException e) { Warn("SQL Server cannot read this backup: " + e.Message + "\n\n(A backup from a newer SQL Server version cannot be restored on an older one.)"); return; }

        var foreign = !string.Equals(backupDb, target, StringComparison.OrdinalIgnoreCase) && !backupDb.StartsWith("SaveMor_", StringComparison.OrdinalIgnoreCase);
        if (!TypedConfirm($"Restore {Path.GetFileName(file)} into the helpdesk database {target}?\n\n" +
                          (foreign ? $"CAREFUL: this backup was taken from {backupDb}, which is not a helpdesk database. Only continue if you are sure it holds the helpdesk data.\n\n" : $"(taken from {backupDb})\n\n") +
                          $"Everything changed in {target} since that backup is replaced. First a safety backup of the current {target} is taken, so this can be undone.\n" +
                          $"The helpdesk ({c.Service}) stops meanwhile. The corporate system is not touched.\n\nType RESTORE to continue.", "RESTORE")) return;

        await Busy($"Restore {target} from {Path.GetFileName(file)}", async log =>
        {
            await using var con = new SqlConnection(Cs(c.ConnectionString, 15, "master"));
            await con.OpenAsync();
            async Task Run(string sql, params (string, object)[] ps)
            {
                await using var cmd = con.CreateCommand(); cmd.CommandTimeout = 3600; cmd.CommandText = sql;
                foreach (var (n, v) in ps) cmd.Parameters.AddWithValue(n, v);
                await cmd.ExecuteNonQueryAsync();
            }
            var q = "[" + target.Replace("]", "]]") + "]";
            // 1 safety backup of what is there now (skipped when the database cannot be read, e.g. Recovery Pending)
            string? state;
            await using (var cmd = con.CreateCommand()) { cmd.CommandText = "SELECT state_desc FROM sys.databases WHERE name=@n"; cmd.Parameters.AddWithValue("@n", target); state = (string?)await cmd.ExecuteScalarAsync(); }
            Directory.CreateDirectory(c.BackupFolder);
            if (state == "ONLINE")
            {
                var safety = Path.Combine(c.BackupFolder, $"{target}_before_restore_{DateTime.Now:yyyyMMdd_HHmmss}.bak");
                log($"Safety backup of the current {target} → {safety}");
                await Run("BACKUP DATABASE @db TO DISK=@p WITH COPY_ONLY, INIT, CHECKSUM", ("@db", target), ("@p", safety));
            }
            else log($"{target} is {state ?? "missing"} – no safety backup possible; the restore replaces it.");
            // 2 stop the helpdesk
            await Task.Run(() => { using var sc = new ServiceController(c.Service); if (sc.Status != ServiceControllerStatus.Stopped) { log($"Stopping {c.Service} …"); sc.Stop(); sc.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromMinutes(2)); } });
            try
            {
                // 3 restore over the existing files (logical names from the backup → the database's current file paths)
                var moves = new StringBuilder();
                var existing = new Dictionary<string, string>();
                await using (var cmd = con.CreateCommand())
                {
                    cmd.CommandText = "SELECT type_desc, physical_name FROM sys.master_files WHERE database_id=DB_ID(@n)"; cmd.Parameters.AddWithValue("@n", target);
                    await using var r = await cmd.ExecuteReaderAsync(); while (await r.ReadAsync()) existing.TryAdd(r.GetString(0), r.GetString(1));
                }
                string dataDir;
                await using (var cmd = con.CreateCommand()) { cmd.CommandText = "SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(400))"; dataDir = (string?)await cmd.ExecuteScalarAsync() ?? ""; }
                var parms = new List<(string, object)> { ("@f", file) };
                await using (var cmd = con.CreateCommand())
                {
                    cmd.CommandText = "RESTORE FILELISTONLY FROM DISK=@f"; cmd.Parameters.AddWithValue("@f", file);
                    await using var r = await cmd.ExecuteReaderAsync();
                    var n = 0;
                    while (await r.ReadAsync())
                    {
                        var logical = r["LogicalName"].ToString()!; var type = r["Type"].ToString();
                        var key = type == "L" ? "LOG" : "ROWS";
                        var path = existing.TryGetValue(key, out var p) && n < 2 ? p : Path.Combine(dataDir, $"{target}{(type == "L" ? "_log.ldf" : n == 0 ? ".mdf" : $"_{n}.ndf")}");
                        moves.Append($", MOVE @l{n} TO @p{n}"); parms.Add(($"@l{n}", logical)); parms.Add(($"@p{n}", path)); n++;
                    }
                }
                if (state == "ONLINE") { log("Closing open connections …"); await Run($"ALTER DATABASE {q} SET SINGLE_USER WITH ROLLBACK IMMEDIATE"); }
                log("Restoring …");
                await Run($"RESTORE DATABASE {q} FROM DISK=@f WITH REPLACE, RECOVERY{moves}", parms.ToArray());
                await Run($"ALTER DATABASE {q} SET MULTI_USER; ALTER DATABASE {q} SET AUTO_CLOSE OFF");
                WriteActivity($"Restored {target} from {file}");
                log($"{target} is restored from {Path.GetFileName(file)}.");
            }
            finally
            {
                // 4 start the helpdesk again in any case
                await Task.Run(() => { try { using var sc = new ServiceController(c.Service); if (sc.Status == ServiceControllerStatus.Stopped) { log($"Starting {c.Service} …"); sc.Start(); sc.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromMinutes(2)); } } catch (Exception e) { log($"Could not start {c.Service}: {e.Message}"); } });
            }
            log("People should refresh the helpdesk page. Changes made after the backup was taken are not in the helpdesk any more.");
        });
        LoadBackups();
        _lastDbCheck = DateTime.MinValue;
    }

    private bool TypedConfirm(string text, string word)
    {
        using var f = new Form
        {
            Text = "Please confirm", FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterParent,
            MinimizeBox = false, MaximizeBox = false, ClientSize = new Size(560, 320), Font = Font, BackColor = Color.White,
        };
        var l = new Label { Text = text, Location = new Point(16, 14), Size = new Size(528, 210) };
        var t = new TextBox { Location = new Point(18, 228), Width = 200, Font = new Font("Consolas", 11f) };
        var ok = new Button { Text = "Continue", DialogResult = DialogResult.OK, Location = new Point(344, 270), Size = new Size(110, 36), BackColor = Red, ForeColor = Color.White, FlatStyle = FlatStyle.Flat };
        var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Location = new Point(462, 270), Size = new Size(82, 36) };
        f.Controls.AddRange([l, t, ok, cancel]); f.AcceptButton = ok; f.CancelButton = cancel;
        return f.ShowDialog(this) == DialogResult.OK && t.Text.Trim() == word;
    }

    // ================================================================= database health

    /// <summary>The databases this manager looks after: the helpdesk databases (live and test) and any other SaveMor_* database.</summary>
    private Dictionary<string, string> HelpdeskDatabases()
    {
        var d = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        void Add(string? db, string who) { if (string.IsNullOrEmpty(db)) return; d[db] = d.TryGetValue(db, out var w) ? w + " + " + who : who; }
        Add(_inst.Live.Database, "live helpdesk");
        Add(_inst.Test.Database, "test helpdesk");
        if (_inst.CorporateDatabase != null && d.ContainsKey(_inst.CorporateDatabase)) d[_inst.CorporateDatabase] += " + corporate system";
        return d;
    }

    private async Task LoadDatabasesAsync()
    {
        _dbList.Items.Clear();
        UpdateDataEnabled();
        var cs = Cur.ConnectionString ?? _inst.Live.ConnectionString ?? _inst.Test.ConnectionString;
        if (cs == null) { _healthNote.Text = "No helpdesk settings could be read – install the helpdesk, or start the manager as administrator."; _healthNote.ForeColor = Red; return; }
        var users = HelpdeskDatabases();
        try
        {
            await using var c = new SqlConnection(Cs(cs, 8, "master"));
            await c.OpenAsync();
            await using var cmd = c.CreateCommand(); cmd.CommandTimeout = 20;
            var names = users.Keys.ToList();
            var inList = string.Join(",", names.Select((_, i) => "@n" + i));
            cmd.CommandText = $"""
                SELECT d.name, d.state_desc, d.is_auto_close_on, (SELECT SUM(CAST(size AS BIGINT))*8/1024 FROM sys.master_files f WHERE f.database_id=d.database_id),
                  (SELECT MAX(b.backup_finish_date) FROM msdb.dbo.backupset b WHERE b.database_name=d.name AND b.type='D')
                FROM sys.databases d WHERE d.name LIKE 'SaveMor[_]%' {(names.Count > 0 ? $"OR d.name IN ({inList})" : "")} ORDER BY d.name
                """;
            for (var i = 0; i < names.Count; i++) cmd.Parameters.AddWithValue("@n" + i, names[i]);
            await using var r = await cmd.ExecuteReaderAsync();
            int bad = 0, auto = 0;
            while (await r.ReadAsync())
            {
                var name = r.GetString(0); var state = r.GetString(1); var ac = r.GetBoolean(2);
                if (state != "ONLINE") bad++; if (ac) auto++;
                var it = new ListViewItem([name, users.TryGetValue(name, out var u) ? u : "not used by a helpdesk service", state.Replace('_', ' '), ac ? "on" : "off",
                    r.IsDBNull(3) ? "" : $"{r.GetInt64(3)} MB", r.IsDBNull(4) ? "never" : r.GetDateTime(4).ToString("yyyy-MM-dd HH:mm")]) { Tag = name };
                if (state != "ONLINE") it.ForeColor = Red;
                _dbList.Items.Add(it);
            }
            _healthNote.Text = bad > 0 ? $"{bad} database(s) cannot be opened. Close programs that are not needed (Word, browsers) so the PC has free memory, then click Repair database."
                : auto > 0 ? $"All online. {auto} still close themselves when idle – Repair turns that off (recommended)."
                : "All online and staying open. Use Health check now and then.";
            _healthNote.ForeColor = bad > 0 ? Red : auto > 0 ? Amber : Green;
        }
        catch (Exception e) when (e is SqlException or InvalidOperationException) { _healthNote.Text = "Cannot reach SQL Server: " + Short(e.Message); _healthNote.ForeColor = Red; }
    }

    private async Task RepairAsync()
    {
        var c = Cur;
        if (c.ConnectionString == null || c.Database == null) return;
        if (!Confirm($"Repair the helpdesk database {c.Database}?\n\n• if it is in 'Recovery Pending' it is brought back online\n• auto-close is turned off so it stays open\n• it is checked for damage\n• the helpdesk ({c.Service}) is restarted\n\nNothing is deleted. Close programs you do not need first, so the PC has free memory.")) return;
        await Busy($"Repair {c.Database}", async log =>
        {
            await using var con = new SqlConnection(Cs(c.ConnectionString, 15, "master"));
            await con.OpenAsync();
            async Task Run(string sql, int timeout = 1800) { await using var cmd = con.CreateCommand(); cmd.CommandTimeout = timeout; cmd.CommandText = sql; await cmd.ExecuteNonQueryAsync(); }
            string? state; bool autoClose;
            await using (var cmd = con.CreateCommand())
            {
                cmd.CommandText = "SELECT state_desc, is_auto_close_on FROM sys.databases WHERE name=@n"; cmd.Parameters.AddWithValue("@n", c.Database);
                await using var r = await cmd.ExecuteReaderAsync();
                if (!await r.ReadAsync()) { log($"{c.Database} does not exist on this SQL Server. Install / Update creates it."); return; }
                state = r.GetString(0); autoClose = r.GetBoolean(1);
            }
            var q = "[" + c.Database.Replace("]", "]]") + "]";
            if (state is "RECOVERY_PENDING" or "OFFLINE") { log($"{c.Database}: {state.Replace('_', ' ')} – bringing it online …"); await Run($"ALTER DATABASE {q} SET ONLINE"); log("Online."); }
            else if (state != "ONLINE") { log($"{c.Database}: {state} – cannot be repaired here; restore it from a backup (Backup and restore tab)."); return; }
            if (autoClose) { await Run($"ALTER DATABASE {q} SET AUTO_CLOSE OFF"); log("Auto-close turned off."); }
            log("Checking for damage …");
            await Run($"DBCC CHECKDB({q}) WITH NO_INFOMSGS, PHYSICAL_ONLY");
            log("No damage found.");
            await Task.Run(() =>
            {
                try
                {
                    using var sc = new ServiceController(c.Service);
                    if (sc.Status == ServiceControllerStatus.Running) { log($"Restarting {c.Service} …"); sc.Stop(); sc.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromMinutes(1)); }
                    if (sc.Status == ServiceControllerStatus.Stopped) { sc.Start(); sc.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromMinutes(1)); }
                }
                catch (Exception e) when (e is InvalidOperationException or System.ServiceProcess.TimeoutException) { log($"{c.Service}: {e.Message}"); }
            });
            WriteActivity($"Repaired {c.Database}");
            log("The helpdesk database is online and healthy.");
        });
        _lastDbCheck = DateTime.MinValue;
        await LoadDatabasesAsync();
    }

    private async Task CheckDbAsync()
    {
        var c = Cur;
        if (c.ConnectionString == null || c.Database == null) return;
        await Busy($"Health check of {c.Database}", async log =>
        {
            await using var con = new SqlConnection(Cs(c.ConnectionString, 15, "master"));
            await con.OpenAsync();
            await using var cmd = con.CreateCommand(); cmd.CommandTimeout = 3600;
            cmd.CommandText = $"DBCC CHECKDB([{c.Database.Replace("]", "]]")}]) WITH NO_INFOMSGS";
            try { await cmd.ExecuteNonQueryAsync(); log($"{c.Database}: no problems found."); }
            catch (SqlException e) { log($"{c.Database}: PROBLEM – {e.Message}"); }
        });
        await LoadDatabasesAsync();
    }

    /// <summary>Runs Move-HelpdeskDatabase.ps1: the live helpdesk gets its own database (SaveMor_Helpdesk); the corporate system is not changed.</summary>
    private async Task MoveAsync(bool check)
    {
        var script = _inst.PackageDir == null ? null : Path.Combine(_inst.PackageDir, "Move-HelpdeskDatabase.ps1");
        if (script == null || !File.Exists(script)) { Warn("Move-HelpdeskDatabase.ps1 was not found next to SaveMor-Helpdesk-Manager.exe. Use the helpdesk package (the 'publish' folder in 'SaveMor Helpdesk')."); return; }
        if (!check && !TypedConfirm("Give the SaveMor Partner Portal its OWN database (SaveMor_Helpdesk)?\n\n" +
            "• the corporate system and its data are not changed and keep running\n• the current database is backed up first\n" +
            "• only the helpdesk stops, for about 3 minutes\n• all helpdesk data is copied and the counts are checked\n" +
            "• the old helpdesk tables stay in the corporate database (unused) until you remove them\n• if anything fails, the helpdesk goes back to its old database by itself\n\n" +
            "Run 'Check the move' first. Type MOVE to continue.", "MOVE")) return;
        var ok = await RunPowerShell(check ? "Check the helpdesk move" : "Move helpdesk to its own database", $"& '{script.Replace("'", "''")}'" + (check ? " -WhatIf" : ""), confirm: null);
        if (!check && ok)
        {
            _inst = HdInstallation.Detect(); FillInstances();
            WriteActivity("Moved the helpdesk to its own database " + Cur.Database);
            MessageBox.Show(this, $"The SaveMor Partner Portal now has its own database: {Cur.Database}.\n\nThe corporate system was not changed. Next: Install / Update tab > Update the helpdesk.\n" +
                "When the helpdesk has worked for a few days, come back here and click 'Remove old helpdesk tables from the corporate database'.", Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
        else if (!ok) Warn(check ? "The check found a problem – read the Log tab." : "The move stopped – read the Log tab. The helpdesk uses its old database as before.");
        _lastDbCheck = DateTime.MinValue;
        _tabs.SelectedTab = check || !ok ? _logTab : _dbTab;
    }

    /// <summary>After the move: removes the unused helpdesk tables (schema hd) from the corporate database. The corporate data (dbo) is not touched.</summary>
    private async Task DropOldTablesAsync()
    {
        var corpCs = _inst.CorporateConnectionString; var corpDb = _inst.CorporateDatabase; var hdDb = _inst.Live.Database;
        if (corpCs == null || corpDb == null) { Warn("The corporate system's settings could not be read (start the manager as administrator)."); return; }
        if (hdDb == null || _inst.Live.ConnectionString == null) { Warn("The live helpdesk settings could not be read."); return; }
        if (string.Equals(hdDb, corpDb, StringComparison.OrdinalIgnoreCase)) { Warn($"The helpdesk still uses the corporate database {corpDb}. Move it to its own database first."); return; }
        long oldRows, newUsers; int tables;
        try
        {
            await using var c = new SqlConnection(Cs(corpCs, 10));
            await c.OpenAsync();
            await using (var cmd = new SqlCommand("SELECT COUNT(*) FROM sys.tables WHERE SCHEMA_NAME(schema_id)='hd'", c)) tables = Convert.ToInt32(await cmd.ExecuteScalarAsync());
            if (tables == 0) { MessageBox.Show(this, $"The corporate database {corpDb} has no old helpdesk tables – nothing to remove.", Text); return; }
            await using (var cmd = new SqlCommand("SELECT ISNULL(SUM(p.rows),0) FROM sys.tables t JOIN sys.partitions p ON p.object_id=t.object_id AND p.index_id IN (0,1) WHERE SCHEMA_NAME(t.schema_id)='hd'", c))
                oldRows = Convert.ToInt64(await cmd.ExecuteScalarAsync());
            await using var h = new SqlConnection(Cs(_inst.Live.ConnectionString, 10));
            await h.OpenAsync();
            await using (var cmd = new SqlCommand("SELECT COUNT(*) FROM hd.Users", h)) newUsers = Convert.ToInt64(await cmd.ExecuteScalarAsync());
        }
        catch (SqlException e) { Warn("Cannot check the databases: " + e.Message); return; }
        if (newUsers == 0) { Warn($"The helpdesk database {hdDb} has no users yet – the old tables are kept to be safe."); return; }
        if (!TypedConfirm($"Remove the old, unused helpdesk tables from the corporate database {corpDb}?\n\n" +
            $"The helpdesk uses its own database {hdDb} now ({newUsers} user(s)). The {tables} old table(s) hold {oldRows} row(s) that are no longer used.\n" +
            $"{corpDb} is backed up first. The corporate data (dbo) is not touched and the corporate system keeps running.\n\nType REMOVE to continue.", "REMOVE")) return;
        var folder = _inst.Live.BackupFolder;
        await Busy("Remove old helpdesk tables from the corporate database", async log =>
        {
            await using var c = new SqlConnection(Cs(corpCs, 15));
            await c.OpenAsync();
            var bak = Path.Combine(folder, $"{corpDb}_before_removing_old_helpdesk_{DateTime.Now:yyyyMMdd_HHmmss}.bak");
            Directory.CreateDirectory(folder);
            log("Backup → " + bak);
            await using (var b = new SqlCommand("BACKUP DATABASE @db TO DISK=@p WITH COPY_ONLY, INIT, CHECKSUM", c) { CommandTimeout = 3600 })
            { b.Parameters.AddWithValue("@db", corpDb); b.Parameters.AddWithValue("@p", bak); await b.ExecuteNonQueryAsync(); }
            // foreign keys first, then every object in schema hd, then the schema
            const string drop = """
                SET XACT_ABORT ON; BEGIN TRAN;
                DECLARE @s NVARCHAR(MAX) = N'';
                SELECT @s += N'ALTER TABLE hd.' + QUOTENAME(OBJECT_NAME(parent_object_id)) + N' DROP CONSTRAINT ' + QUOTENAME(name) + N';' FROM sys.foreign_keys WHERE SCHEMA_NAME(schema_id)='hd';
                EXEC sp_executesql @s; SET @s = N'';
                SELECT @s += N'DROP VIEW hd.' + QUOTENAME(name) + N';' FROM sys.views WHERE SCHEMA_NAME(schema_id)='hd';
                SELECT @s += N'DROP PROCEDURE hd.' + QUOTENAME(name) + N';' FROM sys.procedures WHERE SCHEMA_NAME(schema_id)='hd';
                SELECT @s += N'DROP TABLE hd.' + QUOTENAME(name) + N';' FROM sys.tables WHERE SCHEMA_NAME(schema_id)='hd';
                EXEC sp_executesql @s;
                IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE SCHEMA_NAME(schema_id)='hd') DROP SCHEMA hd;
                COMMIT;
                """;
            await using (var d = new SqlCommand(drop, c) { CommandTimeout = 600 }) await d.ExecuteNonQueryAsync();
            WriteActivity($"Removed the old helpdesk tables from {corpDb} (backup {bak})");
            log($"The old helpdesk tables were removed from {corpDb}. The corporate data was not touched.");
        });
    }
}
