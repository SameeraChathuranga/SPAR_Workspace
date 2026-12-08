using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Microsoft.Win32;

namespace SaveMor.HelpdeskManager;

/// <summary>Where things are: the two helpdesk services (live and test), their settings, the installation package and the development folder.</summary>
public sealed partial class HdInstallation
{
    public const string LiveService = "SparHelpdesk", TestService = "SparHelpdeskTest", CorporateService = "SparLifecycle";

    /// <summary>One helpdesk service (live or test) with what its settings file says.</summary>
    public sealed record Instance(string Service, bool Test, string? Dir, string? ConnectionString, int Port, string BackupFolder)
    {
        public bool Installed => Dir != null;
        public string Label => Test ? $"Test helpdesk ({Service}, port {Port})" : $"Live helpdesk ({Service}, port {Port})";
        public string DefaultDatabase => Test ? "SaveMor_Helpdesk_Test" : "SaveMor_Helpdesk";
        public string? Database => ConnectionString == null ? null : new SqlConnectionStringBuilder(ConnectionString).InitialCatalog;
        public string? SqlInstance => ConnectionString == null ? null : new SqlConnectionStringBuilder(ConnectionString).DataSource;
        public string SettingsFile => Path.Combine(Dir ?? "", "appsettings.Production.json");
        public string SetupKeyFile => Path.Combine(Dir ?? "", "App_Data", "setup-key.txt");
    }

    public Instance Live { get; private set; } = null!;
    public Instance Test { get; private set; } = null!;
    public string? CorporateConnectionString { get; private set; }   // only to tidy the old helpdesk tables out of the corporate database
    public string? CorporateDatabase => CorporateConnectionString == null ? null : new SqlConnectionStringBuilder(CorporateConnectionString).InitialCatalog;
    public int CorporatePort { get; private set; } = 80;
    public string? PackageDir { get; private set; }   // folder with Install-Helpdesk.ps1 and helpdesk\
    public string? DevRoot { get; private set; }      // SPAR project folder with tools\ and src\

    [GeneratedRegex(@":(\d+)/?$")] private static partial Regex PortRx();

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

    public static HdInstallation Detect()
    {
        var i = new HdInstallation();
        var exeDir = AppContext.BaseDirectory.TrimEnd('\\');
        i.Live = ReadInstance(LiveService, false);
        i.Test = ReadInstance(TestService, true);

        // corporate system (read only: its database may still hold the old helpdesk tables)
        var corp = ServiceDir(CorporateService);
        if (corp != null && ReadSettings(Path.Combine(corp, "appsettings.Production.json")) is { } cfg)
        {
            i.CorporateConnectionString = cfg["ConnectionStrings"]?["Spar"]?.GetValue<string>();
            if (PortRx().Match(cfg["Kestrel"]?["Endpoints"]?["Http"]?["Url"]?.GetValue<string>() ?? "") is { Success: true } h) i.CorporatePort = int.Parse(h.Groups[1].Value);
        }

        // development folder (has tools\ and src\) somewhere above this program
        for (var d = new DirectoryInfo(exeDir); d != null; d = d.Parent)
            if (File.Exists(Path.Combine(d.FullName, "tools", "Install-Helpdesk.ps1")) && Directory.Exists(Path.Combine(d.FullName, "src", "Spar.Helpdesk")))
            { i.DevRoot = d.FullName; break; }

        // installation package: next to this program, or the development folder's publish\
        static bool IsPackage(string? dir) => dir != null && File.Exists(Path.Combine(dir, "Install-Helpdesk.ps1")) && File.Exists(Path.Combine(dir, "helpdesk", "Spar.Helpdesk.exe"));
        if (IsPackage(exeDir)) i.PackageDir = exeDir;
        else if (i.DevRoot != null && IsPackage(Path.Combine(i.DevRoot, "publish"))) i.PackageDir = Path.Combine(i.DevRoot, "publish");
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

    private static JsonNode? ReadSettings(string file)
    {
        try { return File.Exists(file) ? JsonNode.Parse(File.ReadAllText(file)) : null; }
        catch { return null; /* unreadable settings – the status shows what it can */ }
    }

    private static Instance ReadInstance(string service, bool test)
    {
        var dir = ServiceDir(service);
        string? cs = null; var port = test ? 8091 : 8090;
        var backups = test ? @"C:\SPAR\BackupsTest" : @"C:\SPAR\Backups";
        if (dir != null && ReadSettings(Path.Combine(dir, "appsettings.Production.json")) is { } cfg)
        {
            try
            {
                cs = cfg["ConnectionStrings"]?["Helpdesk"]?.GetValue<string>() ?? cfg["ConnectionStrings"]?["Spar"]?.GetValue<string>();
                if (PortRx().Match(cfg["Kestrel"]?["Endpoints"]?["Http"]?["Url"]?.GetValue<string>() ?? cfg["Urls"]?.GetValue<string>() ?? "") is { Success: true } h) port = int.Parse(h.Groups[1].Value);
                if (cfg["Backups"]?["Folder"]?.GetValue<string>() is { Length: > 0 } bf) backups = bf;
            }
            catch (InvalidOperationException) { /* a value of an unexpected type – keep the defaults */ }
        }
        return new Instance(service, test, dir, cs, port, backups);
    }
}
