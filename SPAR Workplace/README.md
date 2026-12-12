# SPAR Workplace – server edition

**People • Assets • Services • Operations.** ASP.NET Core 9 and PostgreSQL 17 backend for the SPAR Workplace web app
(formerly SPAR Lifecycle). Runs on Windows Server (Windows service), Linux (systemd) or Docker.

**Installing for real use:** follow [docs/GO-LIVE-GUIDE.md](docs/GO-LIVE-GUIDE.md) and the full
[installation guide](docs/installation-guide/SPAR_Installation_Guide.pdf). Updating: [update guide](docs/update-guide/SPAR_Update_Guide.html).
Linux and Docker: [deploy/README.md](deploy/README.md).

## Folders
| Folder | What it is |
|---|---|
| `src/Spar.Workplace` | Web server and web app (`wwwroot`) – service `SparWorkplace`, program `Spar.Workplace.exe` |
| `src/Spar.WorkplaceManager` | **SPAR Workplace Server Manager** (`SPAR-Workplace-Manager.exe`) – install, update, status, backups/restore, users, database health, test site |
| `src/Spar.Manager` | Old SPAR Server Manager for the SQL Server edition (kept for the old live system only) |
| `tools` | `Publish.ps1`, `Install-Server.ps1`, `Recover-Admin.ps1`, `Apply-ServerPatch.ps1`, `Build-UserGuide.ps1`, `Test-Api.ps1`; `sqlserver-edition/` = old SQL Server scripts |
| `deploy` | `docker-compose.yml`, `.env.example`, `linux/install.sh`, `linux/spar-workplace.service` |
| `docs` | Installation, update and go-live guides, user journeys, forms, reviews |

## How it works
- `src/Spar.Workplace/wwwroot/index.html` is the prototype, patched by `tools/Apply-ServerPatch.ps1`. Re-run that script
  (or Server Manager › New version) when a new prototype version arrives.
- `wwwroot/js/server-adapter.js` replaces browser storage. It handles server sign-in, sends only the changed records with
  their versions, polls for other users' changes every 8 seconds, and runs backups, import, restore and reset through the server.
- The server (`Program.cs`, `Data/`, `Security/`):
  - Stores every record as JSONB in `records` and writes a full history row per change to `record_history`.
  - Uses optimistic concurrency: a stale write returns 409 and the browser reloads.
  - Enforces write permissions per collection (`Security/AccessRules.cs`) and filters reads by store / region / department scope.
  - Keeps PBKDF2 password hashes only in `credentials`. Sessions use HttpOnly cookies, accounts lock after 5 failed
    attempts, and login is rate-limited.
  - Stores uploads in `files` (bytea), checking the real content type.
  - Keeps gzip snapshots in `backups` (automatic daily, manual, pre-change) and writes a daily `pg_dump` file
    (`Backups:DumpFolder`, kept `Backups:DumpKeepDays` days).

## Run (development)
Needs a local PostgreSQL 17. Keep the connection string in user-secrets, never in `appsettings.json`:
```
dotnet user-secrets --project src/Spar.Workplace set ConnectionStrings:Workplace "Host=localhost;Port=5432;Database=SPARWorkplaceDevDB;Username=spar_workplace_dev;Password=<dev password>"
dotnet run --project src/Spar.Workplace --urls http://localhost:5084
```
On first start the tables are created and a setup key is printed (also in `App_Data/setup-key.txt`). Open the site,
enter the key, choose **Sample data** (development / test only) or **Import an export file from the prototype**, and set
the first administrator's password.

Settings are in `appsettings.json` (connection string `ConnectionStrings:Workplace`, session timeouts, upload limit,
backup schedule, `Site:Mode`, `Api:RequireHttps`).

## Build and install
```
.\tools\Publish.ps1
```
makes `publish-workplace\windows` (app, `SPAR-Workplace-Manager.exe`, `Install-Server.ps1`, `Recover-Admin.ps1`),
`publish-workplace\linux` and `publish-workplace\docker`. On the server run `SPAR-Workplace-Manager.exe` (or
`Install-Server.ps1 -PgAdminPassword (Read-Host -AsSecureString)` as Administrator). Live: service `SparWorkplace`,
folder `C:\SPAR\Workplace`, database `SPARWorkplaceDB`, login `spar_workplace`. Test site: `SparWorkplaceTest`,
`C:\SPAR\WorkplaceTest`, `SPARWorkplaceTestDB`, `spar_workplace_test`, port 8085.

## Tests
`tools/Test-Api.ps1 -User <user> -Password <pw>` runs an API smoke test against a running server, signed in as a
non-administrator. Run it against a development or test site only.

## Known limitations
- Detailed business rules still run in the browser. The server enforces authentication, per-collection write
  permissions, read scope, versioning and the audit trail, but it does not re-validate every workflow rule.
- Single server instance only: writes are serialised in-process.
