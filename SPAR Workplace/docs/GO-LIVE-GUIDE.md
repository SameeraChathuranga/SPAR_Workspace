# SPAR Workplace: go-live guide

**People • Assets • Services • Operations** · ASP.NET Core and PostgreSQL 17 · Windows Server, Linux or Docker

This is the short version. The full guide with screens and samples is `SPAR_Installation_Guide.pdf`; deployment details for Linux and Docker are in `deploy/README.md`.

| Item | Windows Server | Linux | Docker |
|---|---|---|---|
| Service | `SparWorkplace` | `spar-workplace` (systemd) | container `workplace` |
| Program folder | `C:\SPAR\Workplace` | `/opt/spar-workplace` | image `spar-workplace` |
| Database | PostgreSQL 17, `SPARWorkplaceDB`, login `spar_workplace` | same | container `db` (postgres:17) |
| Daily dumps | `C:\SPAR\Backups\Workplace` | `/var/backups/spar-workplace` | volume `backups` |
| Manage it | **SPAR Workplace Server Manager** (Start menu) | `systemctl`, `journalctl` | `docker compose` |

---

## Part A: Prepare the server

### A1. Choose the machine
A server (or, for a pilot, a PC that stays on) with 4 cores, 8 GB RAM and 60 GB free disk, a fixed IP address on the company network, and Windows Server 2022, Ubuntu 24.04 / Debian 12, or Docker.

### A2. PostgreSQL 17
- **Windows:** install PostgreSQL 17 from postgresql.org (EnterpriseDB installer) with **PostgreSQL Server** and **Command Line Tools**, port 5432. Keep the `postgres` password safe – the installer needs it once.
- **Linux:** `sudo apt install -y postgresql-common && sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh && sudo apt install -y postgresql-17 aspnetcore-runtime-9.0`
- **Docker:** nothing to install – PostgreSQL runs in its own container.

### A3. DNS name and HTTPS certificate
Ask the network team for a DNS name (e.g. `workplace.spar.lk`) pointing to the server, and a web server certificate for it. Windows: export it as `.pfx` with the private key. Linux / Docker: put a reverse proxy with HTTPS (Caddy, nginx, Traefik) in front of port 8080.

---

## Part B: Build the installation package
On the development PC, in the `SPAR Workplace` folder:
```powershell
.\tools\Publish.ps1
```
This makes `publish-workplace` with `windows\` (application, **SPAR-Workplace-Manager.exe**, Install-Server.ps1, Recover-Admin.ps1), `linux\` (application and `deploy/linux/install.sh`) and `docker\` (`docker-compose.yml`, `.env.example`).

---

## Part C: Install on the server

### C1. Windows – with SPAR Workplace Server Manager
1. Copy `publish-workplace\windows` to the server and double-click **SPAR-Workplace-Manager.exe** (answer Yes to the administrator prompt).
2. On **Install / Update** fill in: install folder, PostgreSQL server (`localhost`) and port, database name (`SPARWorkplaceDB`), PostgreSQL administrator (`postgres`) and its password, website name, ports, certificate.
3. Click **Install**. The installer creates the login `spar_workplace` (random password, kept only in the protected settings file) and the database, the service `SparWorkplace`, the firewall rule **SPAR Workplace web**, the dumps folder and the Start-menu shortcut, starts the service and shows the **setup key**.

PowerShell instead (as Administrator, in the package folder):
```powershell
.\Install-Server.ps1 -HostName workplace.spar.lk -PfxPath C:\certs\workplace.pfx -PfxPassword (Read-Host -AsSecureString 'Certificate password') -PgAdminPassword (Read-Host -AsSecureString 'postgres password')
```
Pilot without a certificate: `.\Install-Server.ps1 -HttpPort 8080 -PgAdminPassword (Read-Host -AsSecureString 'postgres password')`

### C2. Linux
```bash
cd linux && sudo ./deploy/linux/install.sh
```
Settings: `/etc/spar-workplace/spar-workplace.env`. Setup key: `/opt/spar-workplace/App_Data/setup-key.txt`.

### C3. Docker
```bash
cd deploy && cp .env.example .env   # set DB_PASSWORD
docker compose up -d --build
docker compose logs workplace | grep -i "setup key"
```

### C4. PostgreSQL on another computer
On the database server allow the application server in `pg_hba.conf` (`host all all <app-server-ip>/32 scram-sha-256`), set `listen_addresses`, open TCP 5432 for the application server only. Then install with **PostgreSQL server** = that server (`-PgHost db01.spar.lk`).

### C5. Check
SPAR Workplace Server Manager › Status: Service **Running**, PostgreSQL service **Running**, Website **Responding**, Database **Online (PostgreSQL 17)**, System setup **Waiting for first-time setup**. Then open `https://workplace.spar.lk` from an office PC and from a store.

---
## Part D: First-time setup (in the browser)

1. Open the web address.
2. Enter the **setup key**. It is also saved in `C:\SPAR\Workplace\App_Data\setup-key.txt` on the server.
3. Under **Starting data**, choose one of:
   - **Clean start** (recommended for live use). This creates all standard configuration (roles, permissions, approval workflows, statuses, ticket categories, SLA rules) but no people, assets or tickets.
   - **Import an export file from the prototype**, if staff already entered real data in the HTML prototype. In the prototype, go to **Administration › Data Administration › Export all data**, then choose that file here. People, accounts and any passwords set in the prototype are carried over.
   - **Sample data**, for a training server only. Never use it on the live server.
4. For a clean start, enter the administrator's **full name** and **user name** (for example `it.admin`).
5. Choose a strong **password**: at least 10 characters, with letters and numbers, not containing the user name. Then select **Set up the system**.

You are signed in as the system administrator. The setup key is deleted automatically.

---

## Part E: Configure the organisation

Go to **Administration › Configuration**. Lists are grouped on the left. Work through them in this order, because later lists refer to earlier ones. A clean start contains SPAR examples for the organisation lists: rename, add or deactivate them to match reality. Records are deactivated rather than deleted, so history stays intact.

| Order | Group › list | What to do |
|---|---|---|
| 1 | Organisation › **Regions** | Your operating regions |
| 2 | Organisation › **Location types** | Supermarket, Head Office, Distribution Centre… |
| 3 | Organisation › **Locations** | Every store, head office and DC, with region and type |
| 4 | Organisation › **Departments**, **Designations** | Departments and job titles |
| 5 | Employment › all lists | Review employment types, statuses, separation reasons |
| 6 | Applications and accounts › **Applications**, **Account types**, **Account roles** | POS, Back Office, M365, email… and their roles |
| 7 | Applications and accounts › **Location account limits** | Licence or seat limits per store (e.g. POS logins) |
| 8 | Requests and workflow › **Approval workflow steps** | Who approves what (by role) |
| 9 | Issued items › asset, accessory, SIM and security item types | What you issue to staff |
| 10 | Repair logistics › **Suppliers**, **Supplier contacts** | Your repair and service vendors |
| 11 | **Administration › Helpdesk Configuration** | Support groups, technicians, SLA hours, store reporters |
| 12 | Security › **System roles**, **Role-permission mappings** | Review what each role may do |

Also open the **settings** panel on the Configuration page to set the organisation name and Employee ID prefix.

---

## Part F: Load employees and assets

Use **Administration › Excel Import** for bulk loading:
1. Choose the register: **Employees**, **Assets**, **SIM cards and dongles**, **Microsoft 365 accounts**, **Software licences**, **Suppliers**, **24x7 Retail users** or **Consumables**.
2. Select **Template** and fill it in Excel. Location, department and type names must match part E.
3. Upload it. A **dry run** shows every problem before anything is saved. Fix the problems and upload again, then confirm.

Suggested order: Employees → Assets → SIM cards → Microsoft 365 → Licences.

Other options:
- **People › Employees**: register employees one at a time.
- **Administration › Import Previous System**: if you have a backup file from the earlier "SPAR IT Asset & Helpdesk" tool.
- **Administration › Bulk Update (Excel)**: correct many records at once later.

After loading, open **Administration › Data Administration › Create backup now**.

---

## Part G: Create user accounts and go live

1. Go to **Administration › User Accounts › Create user account**.
2. Choose the employee. Their user name is their **employee number**.
3. Choose their **roles** (Store Manager, IT User, HR Registration User…) and their **scope** (all locations, a region or one store). Scope controls which stores' data they work with.
4. Select **Create and generate password**. The temporary password is shown **once**. Give it to the person privately. They must change it at first sign-in.
5. Forgotten passwords: open the user and select **Reset password**.
6. Leavers lose their sign-in automatically when final clearance is granted.

**Before go-live:**
- [ ] Each role has been tested by one real user (store manager, IT, HR, asset officer).
- [ ] A test ticket, access request, transfer and separation have been taken through end to end, then cancelled.
- [ ] Staff have the web address. Add it to browser favourites or the intranet.
- [ ] The administrator account has a strong password known only to the administrator.
- [ ] HTTPS is working (padlock shown in the browser).

---
---

## Part H: Running the system

### Backups (automatic)
Two layers run by themselves every day:
1. **Database dump** (`pg_dump`): `C:\SPAR\Backups\Workplace\SPARWorkplaceDB_yyyyMMdd_HHmmss.dump`, kept for 30 days. Extra dump at any time: Server Manager › **Back up now**.
2. **Application backup**: a snapshot inside the database. See **Data Administration › Server backups**, where you can download or restore it.

**You must also copy the dumps and `C:\SPAR\Workplace\App_Data` (encryption keys) to another machine or NAS** every day. For example, as a scheduled task:
```powershell
robocopy C:\SPAR\Backups\Workplace \\nas\backups\SPARWorkplace *.dump /MIR /R:2 /W:30
```

**Restoring the whole database** (disaster recovery): Server Manager › **Backup and restore** › select the dump › **Restore selected…** › type RESTORE. A safety dump of the current data is taken first, the service is stopped, the restore runs in one transaction and the service is started again. By hand: `pg_restore --clean --if-exists --no-owner --single-transaction -U spar_workplace -d SPARWorkplaceDB <file>.dump`.

### Monitoring
- **Everything at a glance:** SPAR Workplace Server Manager (service, PostgreSQL, website, database, users, version, memory, newest dump).
- **Errors:** Server Manager › **Recent log entries** (Event Viewer → Application, source **SparWorkplace**; Linux: `journalctl -u spar-workplace`).
- **Database health:** Server Manager › **Database health** – **Health check**, and **Maintenance (VACUUM ANALYZE)** monthly.
- **Who changed what:** **Insight › Audit History** in the app. Every change is also versioned in the database table `record_history`.

### Users and passwords
Server Manager › **Users and passwords** lists every account with roles, last sign-in and lockouts; **Reset password…** gives a temporary password (lockouts end at once). Deleted administrator: `Recover-Admin.ps1` (installation guide, Part S).

### Updating to a new version (no coding)
Configuration changes (stores, roles, workflows, SLA, suppliers…) are made inside the app and need no update. New registers come from **Administration › Module Builder**.

When a **new prototype HTML** arrives:
1. On the development PC: Server Manager › **New version (developer PC)** › choose the file › **Build update package** (makes `publish-workplace`).
2. Server Manager › **Back up now**, copy `publish-workplace\windows` to the server, open **SPAR-Workplace-Manager.exe** there and click **Update**. Settings and data are kept. (Linux: `install.sh --update`; Docker: `docker compose up -d --build`.)
3. A **data administrator signs in first**. Any data upgrade in the new version runs at that sign-in. Then users press F5.

If the build reports "Patch point not found", the new file was built differently. Send it to the developer; the running system is not affected. To roll back, build from `src\Spar.Workplace\wwwroot\index.previous.html` or install the previous package again.

### Settings file
`C:\SPAR\Workplace\appsettings.Production.json` (Server Manager › **Settings file**; restart the service after changes):

| Setting | Meaning |
|---|---|
| `ConnectionStrings:Workplace` | PostgreSQL connection (written by the installer) |
| `Site:Mode` | `Live` or `Test` |
| `Auth:IdleTimeoutMinutes` (480) | Sign out after inactivity |
| `Auth:MaxFailedAttempts` (5) / `LockoutMinutes` (15) | Password lockout |
| `Files:MaxUploadMB` (10) | Largest upload |
| `Backups:DumpFolder` / `DumpKeepDays` (30) / `PgDumpPath` | Daily database dumps |

---

## Part K: Access from other PCs and from the internet

**Office PCs:**
1. Connect the server to the office network by cable or office Wi-Fi. A phone hotspot or USB tethering will not work.
2. In SPAR Workplace Server Manager, check the **Other PCs** row. If the network is "Public", click **Allow other PCs** (company network only).
3. Open the address shown there from other PCs.
4. Ask the network team for a fixed IP and a DNS name for the server.

**From the internet** (never by opening router ports):
- **A. VPN** (company VPN or Tailscale). The system stays private; users run the VPN app. This is the most secure option.
- **B. Cloudflare Tunnel with Cloudflare Access.** You get a normal HTTPS address such as `https://workplace.spar.lk`, and users pass an e-mail code or company sign-in before reaching the SPAR sign-in page.

---
## Security checklist
- [ ] HTTPS only for anything outside the server room. Do not publish the system to the internet without a VPN or reverse proxy agreed with IT security.
- [ ] The firewall rule is limited to Domain and Private networks (the installer default); PostgreSQL port 5432 is not open to the network.
- [ ] Windows / Linux updates and PostgreSQL 17.x updates are applied monthly.
- [ ] Dumps and `App_Data` are copied off the server daily; a restore is tested every quarter on the test site.
- [ ] The `postgres` password is in the company password manager, not on the server.
- [ ] Old prototype HTML files and exports (which contain NIC numbers) are deleted once data is imported.
- [ ] Every user's role is reviewed each quarter (**Administration › User Accounts**).

## Troubleshooting

| Symptom | Fix |
|---|---|
| Installer: "Could not create the PostgreSQL login or database" | Wrong `postgres` password, or PostgreSQL is not running (Server Manager › Start PostgreSQL) |
| Installer: "psql was not found" | Install PostgreSQL 17 with its Command Line Tools, or give `-PgBin` |
| Service starts then stops | Server Manager › Recent log entries. Usually a port already in use (choose other ports) or a wrong certificate password (re-run with `-ResetConfig`) |
| Website: "The database is not available" | PostgreSQL is stopped – Server Manager › Start PostgreSQL |
| Browser cannot connect from stores | Check the DNS name, the firewall rule **SPAR Workplace web**, and the network route from the store |
| "Too many attempts" at sign-in | Wait 15 minutes, an administrator selects **Unlock**, or Server Manager › Users and passwords › Reset password |
| "Someone else changed the same records…" | Two people edited the same record at the same moment. The latest data is reloaded; repeat the change |
| "Not saved – retrying" at the top | The connection to the server dropped. Keep the page open: it saves automatically when the connection returns |
| No `.dump` files appear | Server Manager › Recent log entries ("Database dump failed"): check `Backups:DumpFolder` and `Backups:PgDumpPath` |
