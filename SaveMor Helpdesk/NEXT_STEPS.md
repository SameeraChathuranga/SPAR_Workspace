# Next steps: SaveMor Partner Portal

## Next phase
Finish what is partly done, in this order:
1. Hidden-tab and reconnection tests in a real browser session (T25, T26).
2. Conversation: attachment preview, read receipts, mentions.
3. Report builder: subtotals, per-report access, headers and footers.
4. Dashboards: remaining metrics, saved filters, role-specific dashboards.
5. Localization: translate the new staff screens, then native-speaker review.

## Files to continue
- Workflow: `src/Spar.Helpdesk/Data/Tickets.Workflow.cs`, `wwwroot/js/workflow.js`
- Reports: `src/Spar.Helpdesk/Data/Reports.cs`, `wwwroot/js/report-std.js`, `wwwroot/js/reports.js`
- Report engine: `wwwroot/js/report-core.js` (copy to `SPAR Workplace/src/Spar.Workplace/wwwroot/js/spar-report-core.js`)
- App: `wwwroot/js/pwa.js`, `wwwroot/js/outbox.js`, `wwwroot/sw.js`

## Commands
Dev database users for the tests (dev only):
```bash
sqlcmd -S .\SQLEXPRESS -E -d SPAR_Lifecycle_Dev -i "tools\Add-DevTestUsers.sql"
```
With the dev site running on port 5090:
```bash
.\tools\Test-PortalWorkflow.ps1 -Password <training password>
```
Package:
```bash
.\tools\Publish.ps1
```

## Pending decisions
- https address and domain
- Test sites reachable from outside: temporary links only, or permanently
- Privacy notice wording
- Tree icon or current logo

## Continuation prompt
Continue the SaveMor Partner Portal enhancement from NEXT_STEPS.md. Do not redo completed phases.
