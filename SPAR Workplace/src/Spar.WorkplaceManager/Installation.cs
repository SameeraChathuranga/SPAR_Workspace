using System.ServiceProcess;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Win32;
using Npgsql;

namespace Spar.WorkplaceManager;

/// <summary>
/// Where things are: the installed SPAR Workplace services (live and test), their settings and PostgreSQL connection,
/// the PostgreSQL service and tools on this computer, the installation package and the development folder.
/// </summary>
public sealed partial class Installation
{
    public const string ServiceName = "SparWorkplace";
    public const string TestServiceName = "SparWorkplaceTest";

    /// <summary>One site the manager looks after: the live system or the test site.</summary>
    public sealed record Site(string Service, bool Test, string? Dir, string? ConnectionString, int HttpPort, int? HttpsPort, string BackupFolder)
    {
        public bool Installed => Dir != null;
        public string SettingsFile => Path.Combine(Dir ?? "", "appsettings.Production.json");
        public string SetupKeyFile => Path.Combine(Dir ?? "", "App_Data", "setup-key.txt");
        private NpgsqlConnectionStringBuilder? B => ConnectionString == null ? null : new NpgsqlConnectionStringBuilder(ConnectionString);
        public string? Database => B?.Database;
        public string? PgHost => B?.Host;
        public int PgPort => B?.Port ?? 5432;
        public string? PgUser => B?.Username;
        public bool PgIsLocal => IsLocalHost(PgHost);
        public string Label => Test ? "test site" : "live system";
    }

    public Site Live { get; private set; } = new(ServiceName, false, null, null, 80, null, @"C:\SPAR\Backups\Workplace");
    public Site Test { get; private set; } = new(TestServiceName, true, null, null, 8080, null, @"C:\SPAR\Backups\WorkplaceTest");
    public bool IsInstalled => Live.Installed;

    public string? PackageDir { get; private set; }   // folder with Install-Server.ps1 and app\Spar.Workplace.exe
    public string? DevRoot { get; private set; }      // project folder with tools\ and src\Spar.Workplace
    public bool RunningFromPublish { get; private set; }
    public string? PgBin { get; private set; }        // folder of psql.exe / pg_dump.exe / pg_restore.exe
    public string? PgService { get; private set; }    // Windows service of PostgreSQL on this computer (postgresql-x64-17 …)

    public string? Psql => PgBin == null ? null : Path.Combine(PgBin, "psql.exe");
    public string? PgDump => PgBin == null ? null : Path.Combine(PgBin, "pg_dump.exe");
    public string? PgRestore => PgBin == null ? null : Path.Combine(PgBin, "pg_restore.exe");

    public static bool IsLocalHost(string? host) =>
        host is null or "" or "localhost" or "127.0.0.1" or "::1" || host.Equals(Environment.MachineName, StringComparison.OrdinalIgnoreCase);

    [GeneratedRegex(@":(\d+)/?$")] private static partial Regex PortRx();

    public static Installation Detect()
    {
        var i = new Installation();
        var exeDir = AppContext.BaseDirectory.TrimEnd('\\');
        i.Live = ReadSite(ServiceName, false, 80, @"C:\SPAR\Backups\Workplace") ?? i.Live;
        i.Test = ReadSite(TestServiceName, true, 8080, @"C:\SPAR\Backups\WorkplaceTest") ?? i.Test;

        // PostgreSQL tools: the newest version under Program Files (the PostgreSQL Windows installer puts them there)
        var bins = new List<string>();
        foreach (var root in new[] { Environment.GetEnvironmentVariable("ProgramFiles"), Environment.GetEnvironmentVariable("ProgramW6432") }.Distinct())
        {
            var pg = root == null ? null : Path.Combine(root, "PostgreSQL");
            if (pg != null && Directory.Exists(pg))
                bins.AddRange(Directory.GetDirectories(pg).Select(d => Path.Combine(d, "bin")).Where(b => File.Exists(Path.Combine(b, "psql.exe"))));
        }
        i.PgBin = bins.OrderByDescending(b => int.TryParse(new DirectoryInfo(b).Parent!.Name.Split('.')[0], out var v) ? v : 0).FirstOrDefault();
        // the PostgreSQL service (name chosen by the installer, e.g. postgresql-x64-17)
        try { i.PgService = ServiceController.GetServices().Select(s => s.ServiceName).Where(n => n.StartsWith("postgresql", StringComparison.OrdinalIgnoreCase)).OrderByDescending(n => n).FirstOrDefault(); }
        catch (InvalidOperationException) { }

        // development folder (has tools\ and src\Spar.Workplace) somewhere above this program
        for (var d = new DirectoryInfo(exeDir); d != null; d = d.Parent)
            if (File.Exists(Path.Combine(d.FullName, "tools", "Publish.ps1")) && Directory.Exists(Path.Combine(d.FullName, "src", "Spar.Workplace")))
            { i.DevRoot = d.FullName; break; }

        // installation package: next to this program, or the development folder's publish-workplace\windows
        static bool IsPackage(string? dir) => dir != null && File.Exists(Path.Combine(dir, "Install-Server.ps1")) && File.Exists(Path.Combine(dir, "app", "Spar.Workplace.exe"));
        var devPkg = i.DevRoot == null ? null : Path.Combine(i.DevRoot, "publish-workplace", "windows");
        if (IsPackage(exeDir)) i.PackageDir = exeDir;
        else if (IsPackage(devPkg)) i.PackageDir = devPkg;
        i.RunningFromPublish = i.DevRoot != null && exeDir.StartsWith(Path.Combine(i.DevRoot, "publish-workplace"), StringComparison.OrdinalIgnoreCase);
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

    private static Site? ReadSite(string service, bool test, int defaultPort, string defaultBackups)
    {
        var dir = ServiceDir(service);
        if (dir == null) return null;
        string? cs = null; var port = defaultPort; int? https = null; var backups = defaultBackups;
        try
        {
            var f = Path.Combine(dir, "appsettings.Production.json");
            if (File.Exists(f))
            {
                var cfg = JsonNode.Parse(File.ReadAllText(f));
                cs = cfg?["ConnectionStrings"]?["Workplace"]?.GetValue<string>();
                var ep = cfg?["Kestrel"]?["Endpoints"];
                if (PortRx().Match(ep?["Http"]?["Url"]?.GetValue<string>() ?? "") is { Success: true } h) port = int.Parse(h.Groups[1].Value);
                if (PortRx().Match(ep?["Https"]?["Url"]?.GetValue<string>() ?? "") is { Success: true } s) https = int.Parse(s.Groups[1].Value);
                if (cfg?["Backups"]?["DumpFolder"]?.GetValue<string>() is { Length: > 0 } bf) backups = bf;
            }
        }
        catch { /* unreadable settings (start the manager as administrator) – shown as unknown */ }
        return new Site(service, test, dir, cs, port, https, backups);
    }
}
