# Current build status: SaveMor Partner Portal

Updated 8 November 2026. Nothing below is on the live site until **Update** is run in the manager.

## Phases
| Phase | Work | State |
|---|---|---|
| 1 | Inspect, checkpoint | Done: `checkpoints/before-portal-enhancement_20261108_2246.zip` |
| 2 | Rename | Done in code, tools, docs text. Service names, exe names, folders, tables unchanged on purpose |
| 3 | Migrations | Done, applied to `SPAR_Lifecycle_Dev` |
| 4–6 | myPOS intake, external number, transfers | Done, tested |
| 7 | Master Data collaboration | Done, tested |
| 8 | Conversation | Mostly done. Not done: mentions, editing, read receipts, attachment preview |
| 9 | Logging on behalf | Done, tested. Consent is a reminder on the form, not a recorded field |
| 10–11 | Read state, real-time | Done. Hidden-tab behaviour and reconnection not fully tested |
| 12 | Dashboards | Mostly done: new measures, 5 new report types, drill-down. Not all listed metrics; no saved filters; no Partner or Master Data dashboard of their own |
| 13 | Report builder | Partly: orientation and chart added. Missing subtotals, per-report headers/footers, per-report role access |
| 14 | Print and PDF | Done on the standard engine. Sinhala/Tamil layout tested; printed PDF of those not checked by eye |
| 15 | Localization | Partly: missing-text recording and status screen. No translation keys, no review workflow; new staff screens are English |
| 16 | PWA | Done except testing on real phones; needs https |
| 17 | Server selection | Not built: one deployment only, not justified |
| 18 | Push | Privacy-safe text done. Per-event preferences not done |
| 19 | Builds and tests | Done, see below |
| 20 | Documentation | `docs/PORTAL-GUIDE.md` instead of 23 separate guides; old guide chapters not rewritten |

## Last results
- Build: Spar.Helpdesk, both managers succeeded. Package built by `tools/Publish.ps1`.
- Migration: applied on dev. Add-only: 3 tables, 19 columns on `hd.Tickets`, 4 indexes, one wording update in `hd.Settings`.
- Tests: `tools/Test-PortalWorkflow.ps1`: 58 of 58. Results in `docs/test-results-workflow.txt`.

## Known issues
- **Memory:** the PC has about 0.3 to 1 GB free. SQL Server was seen at 64 MB. Queries needing a memory grant wait about 25 seconds. The report query was fixed with `OPTION (LOOP JOIN, MAXDOP 1)`. Other heavy queries may show the same thing.
- Statuses are fixed in code, not configurable.
- Existing myPOS tickets keep their current status; only new or transferred ones enter review.

## Manual actions
- Back up, then run Update in both managers.
- Choose the https route (Cloudflare Tunnel).
- Replace the temporary logo/icon if a tree icon is wanted: the current icons use the SaveMor logo.
- Have Sinhala and Tamil reviewed by a native speaker.
- Decide on a privacy notice line about the offline copy and manual logging.

## Assumptions
- "SaveMor Partner Helpdesk" (this project) is the system meant, not the separate React portal at `Desktop\SaveMor\savemor-portal`.
- Ticket numbers stay `TK-yyyy-nnnnnnn`, as chosen earlier; the brief's `SM-TKT-…` was read as an example.
