# SPAR Lifecycle, Asset and Helpdesk: go-live guide

This guide installs the server edition on a Windows server and prepares it for real use. Follow the parts in order. Plan for about half a day for parts A to D, plus however long your data takes to load in parts E to G.

| Part | What | Who | Time |
|---|---|---|---|
| A | Prepare the server, DNS name and certificate | IT / network | 1–2 h |
| B | Build the installation package | IT | 5 min |
| C | Install the service | IT (server admin) | 15 min |
| D | First-time setup in the browser | System administrator | 5 min |
| E | Configure the organisation | System administrator + HR + IT | 1–3 days |
| F | Load employees and assets | HR + Asset officer | depends on volume |
| G | Create user accounts and go live | System administrator | 1 day |
| H | Daily running, backups and updates | IT | ongoing |

---

## Part A: Prepare the server

### A1. Choose the machine
- **Windows Server 2019 or 2022.** Windows 10/11 Pro is acceptable for a pilot if the PC stays switched on.
- At least 2 CPU cores, 4 GB RAM and 20 GB free disk space, plus space for backups.
- A fixed IP address. The server must be reachable from every store, so ask the network team.

### A2. SQL Server
- **SQL Server 2019 or 2022.** Express is free and is enough to start (it has a 10 GB database limit, which is years of data for this system). Move to Standard edition later if needed. An existing SQL Server 2019 instance can be used as it is.
- During installation choose **Windows Authentication** and add yourself as an administrator.
- Also install **SQL Server Management Studio (SSMS)**. It includes `sqlcmd`, which the installer uses.
- This PC already has SQL Server 2022 Express (`.\SQLEXPRESS`).

### A3. DNS name and HTTPS certificate
1. Ask the network team for a name such as `elm.spar.lk` pointing to the server's IP.
2. Get a certificate for that name, either from your internal certificate authority (Active Directory Certificate Services) or from a public CA.
3. Export it as a **.pfx file including the private key**, protected with a password.

HTTPS is required for real use, because passwords and employee NIC numbers are sent over the network. For a short pilot inside the office you can start with HTTP and add the certificate later (see C3).

---

## Part B: Build the installation package

On the PC that has this project (needs the .NET 9 SDK), open PowerShell in the `SPAR` folder:

```powershell
.\tools\Publish.ps1
```

This creates a `publish` folder containing:
- `app\`: the complete application. It is self-contained, so the server does not need .NET installed.
- `Install-Server.ps1`: the installer.
- `GO-LIVE-GUIDE.md`: this guide.

---

## Part C: Install on the server

### C1. Copy the package
Copy the whole `publish` folder to the server, for example to `C:\Install\SPAR`.

### C2. Run the installer
Open **PowerShell as Administrator** on the server:

```powershell
cd C:\Install\SPAR
Set-ExecutionPolicy -Scope Process Bypass
.\Install-Server.ps1 -HostName elm.spar.lk -PfxPath C:\certs\elm.pfx -PfxPassword (Read-Host -AsSecureString 'Certificate password')
```

Optional settings (defaults in brackets):

| Option | Meaning |
|---|---|
| `-InstallDir` (`C:\SPAR\Lifecycle`) | Where the application is installed |
| `-SqlInstance` (`.\SQLEXPRESS`) | SQL Server instance |
| `-Database` (`SPAR_Lifecycle`) | Database name |
| `-HttpPort` (80) / `-HttpsPort` (443) | Web ports. If IIS already uses 80/443, pick others, e.g. 8080/8443 |
| `-BackupFolder` (`C:\SPAR\Backups`) | Where nightly SQL Server backups are written |

The installer:
1. Copies the application.
2. Writes the configuration file.
3. Creates the Windows service **SparLifecycle**. It runs under its own low-privilege account, `NT SERVICE\SparLifecycle`, and restarts automatically after a failure.
4. Creates the database and gives that account access to that database only.
5. Prepares the backup folder.
6. Opens the firewall port(s).
7. Starts the service.

At the end it prints the **web address** and a **setup key**. Keep the setup key for part D.

### C3. Pilot without a certificate (optional)
```powershell
.\Install-Server.ps1 -HttpPort 8080
```
To add HTTPS later, run it again with `-PfxPath ... -PfxPassword ... -ResetConfig`.

### C4. Check
- Run `services.msc` and confirm **SPAR Lifecycle, Asset and Helpdesk** is *Running*.
- From another PC, open `https://elm.spar.lk`. You should see **First-time setup**.

---

### C5. SQL Server on another computer (optional)
The service's Windows account is only known on its own computer, so a separate database server needs a **SQL login**.

On the SQL Server computer, the DBA:
1. Enables **SQL Server and Windows Authentication mode** (SSMS › server Properties › Security), then restarts SQL Server.
2. Enables **TCP/IP** (SQL Server Configuration Manager). For a named instance, they also start the **SQL Server Browser** service.
3. Opens the firewall for TCP 1433 (or the instance port), plus UDP 1434 for named instances.

In SPAR Server Manager:
- Set **SQL Server instance** to `SQLSRV01\SQLEXPRESS`.
- Set **SQL sign-in** to **SQL login**, and enter a new login name (e.g. `spar_app`) and password.
- Optionally enter an SQL admin login such as `sa` (used only to create the database and login, and not saved).
- Click **Install**.

Or run:
```powershell
.\Install-Server.ps1 -SqlInstance SQLSRV01\SQLEXPRESS -SqlUser spar_app -SqlPassword (Read-Host -AsSecureString) -SqlAdminUser sa -SqlAdminPassword (Read-Host -AsSecureString)
```
Nightly `.bak` backups of a remote database must be scheduled on that SQL Server by the DBA. The daily in-app backups still run.

---
## Part D: First-time setup (in the browser)

1. Open the web address.
2. Enter the **setup key**. It is also saved in `C:\SPAR\Lifecycle\App_Data\setup-key.txt` on the server.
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

## Part H: Running the system

### Backups (automatic)
Two layers run by themselves every day:
1. **SQL Server backup**: a full `.bak` file in `C:\SPAR\Backups`, kept for 30 days.
2. **Application backup**: a snapshot inside the database. See **Data Administration › Server backups**, where you can download or restore it.

**You must also copy `C:\SPAR\Backups` to another machine or NAS** every day, because a backup on the same disk does not survive a disk failure. For example, as a scheduled task:
```powershell
robocopy C:\SPAR\Backups \\nas\backups\SPAR_Lifecycle *.bak /MIR /R:2 /W:30
```

**Restoring the whole database** (disaster recovery):
1. Stop the **SparLifecycle** service.
2. In SSMS, right-click **Databases › Restore Database…**, choose the `.bak` file and select *Overwrite*.
3. Start the service.

### Monitoring
- **Service status:** `services.msc` → SPAR Lifecycle, Asset and Helpdesk.
- **Errors:** Event Viewer → Windows Logs → Application, source **SparLifecycle**.
- **Who changed what:** **Insight › Audit History** in the app. Every change is also versioned in the database table `RecordHistory`.

### Updating to a new version (no coding)
Configuration changes (stores, roles, workflows, SLA, suppliers…) are made inside the app and need no update. New registers come from **Administration › Module Builder**.

When a **new prototype HTML** arrives:
1. On the development PC, double-click **`Update-System.bat`** in the `SPAR` folder and choose the new file. It connects the file to the server, regenerates the server's write rules for configuration lists, and builds the `publish` package.
2. Take a backup in the app, copy `publish` to the server and run `.\Install-Server.ps1` (no options) as Administrator. Settings and data are kept.
3. A **data administrator signs in first**. Any data upgrade in the new version runs at that sign-in. Then users press F5.

If the tool reports "Patch point not found", the new file was built differently. Send it to the developer; the running system is not affected. To roll back, choose `src\Spar.Lifecycle\wwwroot\index.previous.html` in the same tool.
### Settings file
`C:\SPAR\Lifecycle\appsettings.Production.json` (restart the service after changes):

| Setting | Meaning |
|---|---|
| `Auth:IdleTimeoutMinutes` (480) | Sign out after inactivity |
| `Auth:MaxFailedAttempts` (5) / `LockoutMinutes` (15) | Password lockout |
| `Files:MaxUploadMB` (10) | Largest photo or PDF upload |
| `Backups:SqlBackupKeepDays` (30) | How long `.bak` files are kept |

---

## Part K: Access from other PCs and from the internet

**Office PCs:**
1. Connect the server to the office network by cable or office Wi-Fi. A phone hotspot or USB tethering will not work.
2. In SPAR Server Manager, check the **Other PCs** row. If the network is "Public", click **Allow other PCs** (company network only).
3. Open the address shown there, e.g. `http://192.168.10.25/`, from other PCs.
4. Ask the network team for a fixed IP and a DNS name for the server.

**From the internet** (never by opening router ports):
- **A. VPN** (company VPN or Tailscale). The system stays private; users run the VPN app. This is the most secure option.
- **B. Cloudflare Tunnel with Cloudflare Access.** You get a normal HTTPS address such as `https://elm.spar.lk`, and users pass an e-mail code or company sign-in before reaching the SPAR sign-in page. In Zero Trust › Networks › Tunnels, create a tunnel and install `cloudflared` on the server. Add a public hostname pointing to `HTTP localhost:80`, then add an Access application with an *Emails ending in @spar.lk* policy.

The server already trusts a tunnel running on the same computer, so it sees the real visitor address and HTTPS.

---
## Security checklist
- [ ] HTTPS only for anything outside the server room. Do not publish the system to the internet without a VPN or reverse proxy agreed with IT security.
- [ ] The firewall rule is limited to Domain and Private networks (the installer default).
- [ ] Windows Update and SQL Server updates are applied monthly.
- [ ] Old prototype HTML files and exports (which contain NIC numbers) are deleted from shared drives and laptops once data is imported.
- [ ] Every user's role is reviewed each quarter (**Administration › User Accounts**).
- [ ] **Known limitation:** the server checks every *change* against the user's permissions, but it sends all records to every signed-in user, and the screens then filter by store or region. A technically skilled user could see other stores' records, including NIC numbers, with browser developer tools. Give accounts only to staff who need the system until server-side read filtering is added.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Installer: "Could not create the database or login" | Run it as a Windows user who is a SQL Server administrator |
| Service starts then stops | Check Event Viewer (source SparLifecycle). Usually a port already in use (choose other ports) or a wrong certificate password (re-run with `-ResetConfig`) |
| Browser cannot connect from stores | Check the DNS name, the firewall rule **SPAR Lifecycle web**, and the network route from the store |
| "Too many attempts" at sign-in | Wait 15 minutes, or an administrator selects **Unlock** in **Administration › Sign-in & Passwords** |
| "Someone else changed the same records…" | Two people edited the same record at the same moment. The latest data is reloaded; repeat the change |
| "Not saved – retrying" at the top | The connection to the server dropped. Keep the page open: it saves automatically when the connection returns |
| No `.bak` files appear | The SQL Server service account needs write access to `C:\SPAR\Backups`. The installer sets this for local instances |
