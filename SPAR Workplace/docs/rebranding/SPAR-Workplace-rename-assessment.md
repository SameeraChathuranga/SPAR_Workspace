# SPAR Workplace – rename assessment (3.15.0, 8 December 2026; internal names: PostgreSQL edition, December 2026)

New name: **SPAR Workplace** · tagline **People • Assets • Services • Operations** (formerly SPAR Central, before that SPAR Lifecycle).

Rule used: everything a person **reads** says SPAR Workplace. Internal identifiers that nobody sees, but that updates,
backups and the server depend on, keep their names until a planned migration (below).

## Done in 3.15.0 (safe – renamed)

| Area | Before | Now |
|---|---|---|
| Browser tab, top bar, sign-in page, installed app (manifest) | SPAR Central – Enterprise Lifecycle, Asset & Service Management Platform | SPAR Workplace – People • Assets • Services • Operations |
| About System, release notes, user guide (Help Centre and PDF) | SPAR Central / SPAR Lifecycle | SPAR Workplace |
| Report header and footer, CAPEX PDF, print footers | SPAR Central | SPAR Workplace |
| E-mail header, footer, sender name (also when an old name was saved in the channel settings) | SPAR Central, "the SPAR Sri Lanka system" | SPAR Workplace |
| Notification hints | SPAR › Approvals | SPAR Workplace › Approvals |
| Branding saved in Administration › Branding and wording | old names | shown as SPAR Workplace at once; rewritten in the settings the first time a data administrator signs in |
| Screens that named the product (IT Systems Registry "Accounts in …", registry import messages, test pack, export check) | SPAR Lifecycle | SPAR Workplace |
| SPAR Server Manager window and file properties | SPAR Server Manager / SPAR Employee Lifecycle | SPAR Workplace Server Manager / SPAR Workplace |
| Windows service display name and description (set on every install and update) | SPAR Lifecycle, Asset and Helpdesk | SPAR Workplace (test site: SPAR Workplace (TEST SITE)) |
| Firewall rule (the old rule is removed by the update) | SPAR Lifecycle web | SPAR Workplace web |
| SQL backup set name | SPAR Lifecycle automatic / manual backup | SPAR Workplace automatic / manual backup |
| Web server file properties | – | Product "SPAR Workplace" |
| Guides: installation, update, go-live, user journeys, README, design reviews | SPAR Lifecycle | SPAR Workplace (PDFs regenerated) |

Kept on purpose – business words, not the product name: the **Lifecycle** module (joiners, movers, leavers), asset
lifecycle stages and events, the *Asset Lifecycle Report*, "Employee Lifecycle" reports, "Scale Lifecycle Management".
Say if any of these should be renamed (for example Lifecycle → Joiners, Movers & Leavers).

## Internal names – renamed with the PostgreSQL edition (December 2026)

The internal names were renamed together with the move from SQL Server to PostgreSQL. This is a **new installation
beside the old one**, not an in-place rename: the old SQL Server system (service `SparLifecycle`, database
`SPAR_Lifecycle…`, folder `C:\SPAR\Lifecycle`) is left running and untouched until the switch-over.

| Item | Old (SQL Server edition) | New (PostgreSQL edition) |
|---|---|---|
| Windows service | SparLifecycle / SparLifecycleTest | SparWorkplace / SparWorkplaceTest |
| Windows Event Log source | SparLifecycle | SparWorkplace |
| Live database | SPAR_Lifecycle… on SQL Server | SPARWorkplaceDB on PostgreSQL 17, login `spar_workplace` |
| Test / dev databases | SPAR_Lifecycle_Test / _Dev | SPARWorkplaceTestDB (`spar_workplace_test`) / SPARWorkplaceDevDB |
| Tables | dbo.Records, dbo.RecordHistory … | records, record_history … (JSON collection names unchanged) |
| Project, namespace, program | Spar.Lifecycle (.exe/.dll) | Spar.Workplace (.exe/.dll) |
| Install folder | C:\SPAR\Lifecycle | C:\SPAR\Workplace (test: C:\SPAR\WorkplaceTest) |
| Backups | .bak files in C:\SPAR\Backups | pg_dump .dump files in C:\SPAR\Backups\Workplace |
| Server Manager | SPAR-Manager.exe (src/Spar.Manager) | SPAR-Workplace-Manager.exe (src/Spar.WorkplaceManager), Start menu › SPAR Workplace |
| Publish output | publish | publish-workplace (windows, linux, docker) |
| Linux / Docker | – | systemd `spar-workplace`, docker compose (`workplace` + `db`) |
| Source folder | Desktop\SPAR\SPAR Lifecycle | Desktop\SPAR\SPAR Workplace |
| Railway | service `lifecycle`, SQL Server | service `workplace` with Railway PostgreSQL – see RAILWAY.md (settings changed in the Railway dashboard) |

## Switch-over plan (old SQL Server live → new PostgreSQL live)

Do it in a quiet window, after the test site has been checked with a copy of real data.

1. On the old system: Administration › Data administration › **Export all data** (or a fresh in-app backup download).
2. Install the PostgreSQL edition (SPAR Workplace Server Manager › Install) if not done yet, and in first-time setup
   choose **Import an export file** with that file. Check: sign in, About System (record counts), a report, an
   approval, a backup.
3. Stop and disable the old service `SparLifecycle`; move the web address (DNS / ports 80/443) to `SparWorkplace`.
4. **Rollback:** start the old service again – its SQL Server database was never changed. Remove the old system
   (and its database, after a final `.bak`) once the new one has run for a month.
