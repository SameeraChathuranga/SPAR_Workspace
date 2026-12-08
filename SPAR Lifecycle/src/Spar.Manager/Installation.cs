using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Microsoft.Win32;

namespace Spar.Manager;

/// <summary>Where things are: the installed service, its settings, the installation package and the development folder.</summary>
public sealed partial class Installation
{
    public const string ServiceName = "SparLifecycle";

    public string? InstallDir { get; private set; }
    public string? ConnectionString { get; private set; }
    public int HttpPort { get; private set; } = 80;
    public int? HttpsPort { get; private set; }
    public string BackupFolder { get; private set; } = @"C:\SPAR\Backups";
    public string? PackageDir { get; private set; }   // folder with Install-Server.ps1 and app\
    public string? DevRoot { get; private set; }      // SPAR project folder with tools\ and src\
    public bool RunningFromPublish { get; private set; }

    // the other services on this server (each with its own install folder and settings file)
    public sealed record OtherService(string Name, string Dir, string? ConnectionString, int Port)
    {
        public string? Database => ConnectionString == null ? null : new SqlConnectionStringBuilder(ConnectionString).InitialCatalog;
    }
    public OtherService? Helpdesk { get; private set; }      // SparHelpdesk (SaveMor Partner Portal) – only to label its database
    public OtherService? HelpdeskTest { get; private set; }  // SparHelpdeskTest
    public OtherService? TestSite { get; private set; }      // SparLifecycleTest (corporate test site)

    public const string TestServiceName = "SparLifecycleTest";

    /// <summary>One corporate site the manager looks after: the live system or the test site.</summary>
    public sealed record Site(string Service, bool Test, string? Dir, string? ConnectionString, int HttpPort, int? HttpsPort, string BackupFolder)
    {
        public bool Installed => Dir != null;
        public string SettingsFile => Path.Combine(Dir ?? "", "appsettings.Production.json");
        public string SetupKeyFile => Path.Combine(Dir ?? "", "App_Data", "setup-key.txt");
        public string? Database => ConnectionString == null ? null : new SqlConnectionStringBuilder(ConnectionString).InitialCatalog;
        public string? SqlInstance => ConnectionString == null ? null : new SqlConnectionStringBuilder(ConnectionString).DataSource;
        public bool SqlIsLocal => SqlServiceFor(SqlInstance) != null;
        public string Label => Test ? "test site" : "live system";
    }
    public Site Live => new(ServiceName, false, InstallDir, ConnectionString, HttpPort, HttpsPort, BackupFolder);
    public Site Test { get; private set; } = new(TestServiceName, true, null, null, 8080, null, @"C:\SPAR\BackupsTest");

    public bool IsInstalled => InstallDir != null;
    public string SettingsFile => Path.Combine(InstallDir ?? "", "appsettings.Production.json");
    public string SetupKeyFile => Path.Combine(InstallDir ?? "", "App_Data", "setup-key.txt");

    public string? SqlInstance => ConnectionString == null ? null : new SqlConnectionStringBuilder(ConnectionString).DataSource;
    public string? Database => ConnectionString == null ? null : new SqlConnectionStringBuilder(ConnectionString).InitialCatalog;
    public string? SqlUser => ConnectionString == null ? null : new SqlConnectionStringBuilder(ConnectionString).UserID;
    public bool SqlIsLocal => SqlServiceFor(SqlInstance) != null;

    /// <summary>Windows service of a SQL Server instance on this computer (MSSQL$NAME or MSSQLSERVER), or null if it is on another server.</summary>
    public static string? SqlServiceFor(string? instance)
    {
        if (string.IsNullOrWhiteSpace(instance)) return null;
        var s = instance.Trim();
        if (s.StartsWith("tcp:", StringComparison.OrdinalIgnoreCase)) s = s[4..];
        s = s.Split(',')[0];
        var parts = s.Split('\\', 2);
        var host = parts[0];
        bool local = host is "." or "(local)" or "localhost" or "127.0.0.1" || host.Equals(Environment.MachineName, StringComparison.OrdinalIgnoreCase);
        if (!local) return null;
        return parts.Length == 2 && parts[1].Length > 0 && !parts[1].Equals("MSSQLSERVER", StringComparison.OrdinalIgnoreCase) ? "MSSQL$" + parts[1].ToUpperInvariant() : "MSSQLSERVER";
    }

    [GeneratedRegex(@":(\d+)/?$")] private static partial Regex PortRx();

    public static Installation Detect()
    {
        var i = new Installation();
        var exeDir = AppContext.BaseDirectory.TrimEnd('\\');

        // installed service → install folder → its settings
        using (var key = Registry.LocalMachine.OpenSubKey($@"SYSTEM\CurrentControlSet\Services\{ServiceName}"))
        {
            var image = key?.GetValue("ImagePath") as string;
            if (!string.IsNullOrWhiteSpace(image))
            {
                var s = Environment.ExpandEnvironmentVariables(image.Trim());
                var exe = s.StartsWith('"') ? s[1..s.IndexOf('"', 1)] : s.Split(' ')[0];
                i.InstallDir = Path.GetDirectoryName(exe);
            }
        }
        if (i.InstallDir != null && File.Exists(i.SettingsFile))
        {
            try
            {
                var cfg = JsonNode.Parse(File.ReadAllText(i.SettingsFile));
                i.ConnectionString = cfg?["ConnectionStrings"]?["Spar"]?.GetValue<string>();
                var ep = cfg?["Kestrel"]?["Endpoints"];
                if (PortRx().Match(ep?["Http"]?["Url"]?.GetValue<string>() ?? "") is { Success: true } h) i.HttpPort = int.Parse(h.Groups[1].Value);
                if (PortRx().Match(ep?["Https"]?["Url"]?.GetValue<string>() ?? "") is { Success: true } s) i.HttpsPort = int.Parse(s.Groups[1].Value);
                var bf = cfg?["Backups"]?["SqlBackupFolder"]?.GetValue<string>();
                if (!string.IsNullOrWhiteSpace(bf)) i.BackupFolder = bf;
            }
            catch { /* unreadable settings – shown as unknown */ }
        }

        // development folder (has tools\ and src\) somewhere above this program
        for (var d = new DirectoryInfo(exeDir); d != null; d = d.Parent)
            if (File.Exists(Path.Combine(d.FullName, "tools", "Apply-ServerPatch.ps1")) && Directory.Exists(Path.Combine(d.FullName, "src", "Spar.Lifecycle")))
            { i.DevRoot = d.FullName; break; }

        // installation package: next to this program, or the development folder's publish\
        static bool IsPackage(string? dir) => dir != null && File.Exists(Path.Combine(dir, "Install-Server.ps1")) && File.Exists(Path.Combine(dir, "app", "Spar.Lifecycle.exe"));
        if (IsPackage(exeDir)) i.PackageDir = exeDir;
        else if (i.DevRoot != null && IsPackage(Path.Combine(i.DevRoot, "publish"))) i.PackageDir = Path.Combine(i.DevRoot, "publish");

        i.RunningFromPublish = i.DevRoot != null && exeDir.StartsWith(Path.Combine(i.DevRoot, "publish"), StringComparison.OrdinalIgnoreCase);
        i.Helpdesk = ReadOther("SparHelpdesk", "Helpdesk", 8090);
        i.HelpdeskTest = ReadOther("SparHelpdeskTest", "Helpdesk", 8091);
        i.TestSite = ReadOther(TestServiceName, "Spar", 8080);
        if (i.TestSite != null)
        {
            var bf = @"C:\SPAR\BackupsTest"; int? https = null;
            try
            {
                var cfg = JsonNode.Parse(File.ReadAllText(Path.Combine(i.TestSite.Dir, "appsettings.Production.json")));
                if (cfg?["Backups"]?["SqlBackupFolder"]?.GetValue<string>() is { Length: > 0 } f) bf = f;
                if (PortRx().Match(cfg?["Kestrel"]?["Endpoints"]?["Https"]?["Url"]?.GetValue<string>() ?? "") is { Success: true } s) https = int.Parse(s.Groups[1].Value);
            }
            catch { /* unreadable settings – defaults */ }
            i.Test = new Site(TestServiceName, true, i.TestSite.Dir, i.TestSite.ConnectionString, i.TestSite.Port, https, bf);
        }
        return i;
    }

    public static string? ServiceDir(string service)
    {
        using var key = Registry.LocalMachine.OpenSubKey($@"SYSTEM\CurrentControlSet\Services\{service}");
        var image = key?.GetValue("ImagePath") as string;
        if (string.IsNullOrWhiteSpace(image)) return null;
        var s = Environment.ExpandEnvironmentVariables(image.Trim());
        return Path.GetDirectoryName(s.StartsWith('"') ? s[1..s.IndexOf('"', 1)] : s.Split(' ')[0]);
    }

    private static OtherService? ReadOther(string service, string connKey, int defaultPort)
    {
        var dir = ServiceDir(service);
        if (dir == null) return null;
        string? cs = null; var port = defaultPort;
        try
        {
            var f = Path.Combine(dir, "appsettings.Production.json");
            if (File.Exists(f))
            {
                var cfg = JsonNode.Parse(File.ReadAllText(f));
                cs = cfg?["ConnectionStrings"]?[connKey]?.GetValue<string>();
                if (PortRx().Match(cfg?["Kestrel"]?["Endpoints"]?["Http"]?["Url"]?.GetValue<string>() ?? cfg?["Urls"]?.GetValue<string>() ?? "") is { Success: true } h) port = int.Parse(h.Groups[1].Value);
            }
        }
        catch { /* unreadable settings – the status shows what it can */ }
        return new OtherService(service, dir, cs, port);
    }
}
