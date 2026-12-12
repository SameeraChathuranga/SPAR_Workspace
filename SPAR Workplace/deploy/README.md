# SPAR Workplace – deployment (PostgreSQL edition)

SPAR Workplace runs on **.NET 9** and **PostgreSQL 17** (database `SPARWorkplaceDB`). The same program runs on Linux,
in Docker and on Windows Server. Linux with Docker is the reference setup.

| | Linux + Docker (reference) | Linux, no Docker | Windows Server |
|---|---|---|---|
| Install | `docker compose up -d --build` in `deploy/` | `sudo deploy/linux/install.sh` | `windows\Install-Server.ps1` (as Administrator) |
| Runs as | container `workplace` + `postgres:17` | systemd service `spar-workplace` | Windows service `SparWorkplace` |
| Settings | `deploy/.env` (from `.env.example`) | `/etc/spar-workplace/spar-workplace.env` | `C:\SPAR\Workplace\appsettings.Production.json` |
| Keys & setup key | volume `appdata` (`/app/App_Data`) | `/opt/spar-workplace/App_Data` | `C:\SPAR\Workplace\App_Data` |
| Daily dumps | volume `backups` | `/var/backups/spar-workplace` | `C:\SPAR\Backups\Workplace` |
| Update | `docker compose up -d --build` | `sudo deploy/linux/install.sh --update` | run `Install-Server.ps1` again |

## First start
1. Install with one of the three ways above.
2. Open the website. It asks for the **setup key**, which is in `App_Data/setup-key.txt`. Docker and Linux also print it
   in the log.
3. Load the starting data (sample data or the Excel templates) and create the first administrator.

## Configuration keys
| Key | Meaning |
|---|---|
| `ConnectionStrings:Workplace` | `Host=…;Port=5432;Database=SPARWorkplaceDB;Username=spar_workplace;Password=…` |
| `Site:Mode` | `Live` or `Test` (test sites show a banner and send no messages to people) |
| `Backups:DumpFolder`, `Backups:DumpKeepDays` | daily `pg_dump` (custom format) files and how many days to keep them |
| `Backups:PgDumpPath` | full path of `pg_dump` if it is not on the PATH (Windows) |
| `Api:TrustedProxies` | reverse proxy addresses, so the audit log shows real visitor addresses |

In Docker and on Linux, use environment variables with `__` instead of `:`, for example `ConnectionStrings__Workplace`.

## Backups and restore
- **In-app backups**: a full export is kept in the `backups` table every day and before risky changes. You restore
  these from Administration › Backups.
- **Database dumps**: `pg_dump` runs daily into the dump folder. To restore one into an empty database:
  `pg_restore --clean --if-exists --no-owner -d SPARWorkplaceDB <file>.dump`
- Back up the `App_Data` folder (encryption key ring) together with the database. Saved e-mail, SMS and WhatsApp
  passwords cannot be read without it.

## Database design
- `records` holds one row per business record (collection + id). The record itself is a **JSONB** document, together
  with its version, a global change sequence and the soft-delete flag. The server keeps all records in memory and only
  writes whole documents, so the only indexes are the primary key and `seq`. You can report on the data straight from
  SQL, for example `SELECT data->>'ticketNo' FROM records WHERE collection = 'helpdeskTickets'`.
- `record_history` keeps every version of every record (the change history and audit trail).
- `files` holds uploaded documents (`bytea`). `credentials` and `sessions` hold sign-in data that never goes to browsers.
- `outbound_messages` is the e-mail/SMS/WhatsApp outbox (with a partial index on pending messages). `push_devices` holds
  the phones that allowed notifications. `system_info` holds server settings.
- There are no stored procedures, triggers or views: all rules are in the application (`Security/AccessRules.cs`).
  This keeps PostgreSQL easy to move, back up and upgrade.
