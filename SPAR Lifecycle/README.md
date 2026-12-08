# SPAR Lifecycle, Asset and Helpdesk – server edition

ASP.NET Core 9 and SQL Server backend for the single-file SPAR prototype.

**Installing for real use:** follow [docs/GO-LIVE-GUIDE.md](docs/GO-LIVE-GUIDE.md) (build with `tools/Publish.ps1`, install with `Install-Server.ps1`).

## How it works
- `src/Spar.Lifecycle/wwwroot/index.html` is the prototype, patched by `tools/Apply-ServerPatch.ps1`. Re-run that script when a new prototype version arrives.
- `wwwroot/js/server-adapter.js` replaces browser storage. It handles server sign-in, sends only the changed records with their versions, polls for other users' changes every 8 seconds, and runs backups, import, restore and reset through the server.
- The server (`Program.cs`, `Data/`, `Security/`):
  - Stores every record in `dbo.Records` and writes a full history row per change to `dbo.RecordHistory`.
  - Uses optimistic concurrency: a stale write returns 409 and the browser reloads.
  - Enforces write permissions per collection (`Security/AccessRules.cs`): security lists, configuration lists, settings and the append-only audit trail.
  - Keeps PBKDF2 password hashes only in `dbo.Credentials`; hashes imported from the prototype still verify. Sessions use HttpOnly cookies, accounts lock after 5 failed attempts, and login is rate-limited.
  - Stores uploads in `dbo.Files`, checking the real content type (images and PDF only).
  - Keeps gzip backups in `dbo.Backups`, plus an automatic daily one.

## Run (development)
```
dotnet run --project src/Spar.Lifecycle --urls http://localhost:5080
```
On first start the database is created and a setup key is printed (also in `App_Data/setup-key.txt`). Open the site, enter the key, choose **Import an export file from the prototype** (export it from the prototype first: Data administration › Export all data) or **Sample data**, and set the first administrator's password.

Settings are in `appsettings.json` (connection string, session timeouts, upload limit, backup schedule, `Api:RequireHttps`).

## Deploy
```
dotnet publish src/Spar.Lifecycle -c Release -o C:\Services\SparLifecycle
sc.exe create "SPAR Lifecycle" binPath= "C:\Services\SparLifecycle\Spar.Lifecycle.exe --urls https://+:443" start= auto
```
Alternatively, host it in IIS with the ASP.NET Core Hosting Bundle. Use HTTPS, and give the service account `db_owner` on the database (or create the database once with an admin account). Keep regular SQL Server backups as well; the in-app backups do not replace them.

## Tests
`tools/Test-Api.ps1 -User <user> -Password <pw>` runs an API smoke test (18 checks) against a running server, signed in as a non-administrator.

## Known limitations
- Detailed business rules still run in the browser. The server enforces authentication, per-collection write permissions, versioning and the audit trail, but it does not re-validate every workflow rule.
- Reads are not filtered by location or department scope on the server. Any signed-in user receives all records, and the UI filters them.
- Changing your own password does not ask for the current password.
- Single server instance only: writes are serialised in-process.
