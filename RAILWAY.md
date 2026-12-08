# Deploying SPAR on Railway (test site)

One Railway project with three services. Needs the Railway **Hobby** plan or higher, because SQL Server needs about 2 GB RAM.

## 1. `mssql` – SQL Server Express
- New service → **Docker Image** → `mcr.microsoft.com/mssql/server:2022-latest`
- Variables:
  - `ACCEPT_EULA=Y`
  - `MSSQL_PID=Express`
  - `MSSQL_SA_PASSWORD=` a long random password: at least 12 characters, with upper case, lower case, a digit and a symbol
- Volume: mount at `/var/opt/mssql`
- No public domain. The apps reach it privately at `mssql.railway.internal:1433`.

## 2. `lifecycle` – SPAR Lifecycle (corporate)
- New service → **GitHub repo** `SPAR_Workspace` → Settings → Root Directory: `SPAR Lifecycle/src/Spar.Lifecycle` (the Dockerfile is detected automatically)
- Variables:
  - `ConnectionStrings__Spar=Server=mssql.railway.internal,1433;Database=SPAR_Lifecycle_Test;User Id=sa;Password=${{mssql.MSSQL_SA_PASSWORD}};TrustServerCertificate=True;Encrypt=True`
  - `Site__Mode=Test`
  - `Setup__Key=` a random setup key you choose (you type it on the first-run setup page)
- Volume: mount at `/app/App_Data` (keeps the encryption keys between deploys)
- Networking → Generate Domain → port `8080`

## 3. `helpdesk` – SaveMor Helpdesk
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
Each app creates its own database and tables. Open each domain and finish setup with the setup key you chose. Both sites start empty: do not load live employee data until moving it to a cloud host has been approved (PDPA).
