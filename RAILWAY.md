# Deploying SPAR on Railway (test site)

One Railway project with four services. SPAR Workplace uses **PostgreSQL**; the SaveMor Helpdesk still uses SQL Server.
SQL Server needs about 2 GB RAM, so the Railway **Hobby** plan or higher is needed while the helpdesk runs there.

## 1. `postgres` – PostgreSQL (for SPAR Workplace)
- New service → **Database** → **PostgreSQL** (Railway's template, with its own volume).
- No public domain needed. SPAR Workplace reaches it privately with the template's variables.

## 2. `workplace` – SPAR Workplace (corporate)
- New service → **GitHub repo** `SPAR_Workspace` → Settings → Root Directory: `SPAR Workplace/src/Spar.Workplace`
  (the Dockerfile is detected automatically; it includes `pg_dump` 17)
- Variables:
  - `ConnectionStrings__Workplace=Host=${{postgres.PGHOST}};Port=${{postgres.PGPORT}};Database=${{postgres.PGDATABASE}};Username=${{postgres.PGUSER}};Password=${{postgres.PGPASSWORD}}`
  - `Site__Mode=Test`
  - `Setup__Key=` a random setup key you choose (you type it on the first-run setup page)
  - `Backups__DumpFolder=/app/App_Data/dumps` (or empty to switch the daily dump off and rely on Railway's volume backups)
- Volume: mount at `/app/App_Data` (keeps the encryption keys and dumps between deploys)
- Networking → Generate Domain → port `8080`
- Health check path: `/api/status`
- If an older service named `lifecycle` exists: change its Root Directory and variables as above (the old
  `ConnectionStrings__Spar` is no longer used) and rename it to `workplace` in its Settings.

## 3. `mssql` – SQL Server Express (only for the SaveMor Helpdesk)
- New service → **Docker Image** → `mcr.microsoft.com/mssql/server:2022-latest`
- Variables:
  - `ACCEPT_EULA=Y`
  - `MSSQL_PID=Express`
  - `MSSQL_SA_PASSWORD=` a long random password: at least 12 characters, with upper case, lower case, a digit and a symbol
- Volume: mount at `/var/opt/mssql`
- No public domain. The helpdesk reaches it privately at `mssql.railway.internal:1433`.

## 4. `helpdesk` – SaveMor Helpdesk
- New service → same GitHub repo → Root Directory: `SaveMor Helpdesk/src/Spar.Helpdesk`
- Variables:
  - `ConnectionStrings__Helpdesk=Server=mssql.railway.internal,1433;Database=SaveMor_Helpdesk_Test;User Id=sa;Password=${{mssql.MSSQL_SA_PASSWORD}};TrustServerCertificate=True;Encrypt=True`
  - `Database__CreateIfMissing=true`
  - `Site__Mode=Test`
  - `Setup__Key=` a random setup key
  - `Backups__Enabled=false` (its nightly `.bak` writes to a Windows path; use Railway volume backups instead)
- Volume: mount at `/app/App_Data`
- Networking → Generate Domain → port `8080`
- Health check path: `/health/ready`

## First start
Each app creates its own tables. Open each domain and finish setup with the setup key you chose. Both sites start
empty: do not load live employee data until moving it to a cloud host has been approved (PDPA).
