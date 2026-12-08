# SaveMor Partner Portal: operating guide (November 2026)

This one guide covers the workflow, reporting, mobile and administration changes. The older HTML and PDF guides carry the new name, but their chapters were not rewritten.

## Ticket workflow

### IR Partner
Report → **SPAR support** or **myPOS support** → topic → subtopic → priority. The channel is recorded as Partner Portal. Topics and subtopics are managed in Admin › Services and Admin › Issue types.

### myPOS
A myPOS ticket starts as **Pending myPOS review**. Nothing else can be done until it is decided:

| Action | Rule | Result |
|---|---|---|
| Accept Ticket | | Status Accepted by myPOS; partner told; work continues |
| Reject Ticket | Reason required | Status Rejected by myPOS; partner and SPAR supervisors told; ticket kept |
| Transfer to SPAR IT | Reason required | Same number; reason visible only to SPAR, myPOS and collaborators; optional message for the partner |

Use Reject when myPOS declines responsibility. Use Transfer when the ticket belongs to SPAR IT.

### myPOS ticket number
- Can be added any time after accepting.
- Needed before resolving, unless a **No myPOS ticket** reason is recorded.
- Agents can enter it once. Only the coordinator can correct it, with a reason. Every change is in the audit log.
- Search by number; filter **Missing** in Reports; see **myPOS ticket reconciliation**.

### SPAR IT
Works SPAR tickets and sees all myPOS tickets. **Change topic / transfer** to a myPOS topic sends the ticket to Pending myPOS review with the same number. A rejected ticket can be taken over, or a supervisor can send it back for review.

### Master Data collaboration
SPAR IT adds the group with **Add collaborator group**. Master Data then sees that ticket only, can reply, attach files and **Mark my input complete**. It cannot take, transfer or resolve. Removing the group removes access at once.

### Logging for a partner (call, WhatsApp, email, in person)
SPAR IT and myPOS use **New ticket**. Required: store, request method, requesting person. Optional: e-mail, received time, original notes. **Other** needs an explanation. The ticket shows *Logged on behalf of the Partner*. Original notes are visible to staff only. Record only what the request needs.

## Conversation
- **Partner-visible reply**: the partner reads it.
- **Internal note**: SPAR, myPOS and collaborators; never the partner.
- **SPAR internal**: SPAR IT only.

Changing a draft to Partner-visible asks for confirmation. Drafts stay on the device until sent or sign-out.

## Notifications and live updates
- Opening a ticket marks only your own notifications for it as read.
- A reply on the ticket you are reading appears in place. The page does not jump; a **New messages** button appears if you are further up.
- A reply on another ticket raises the bell and shows a short message.
- The server tells open apps when something changes (Server-Sent Events). If that connection is down, a light check runs every 30 seconds (`livePollSeconds`, 20 to 300).
- Phone notifications show only the ticket number, not its content.

## Reports
Reports › choose a type. Filters apply to every type, including support area, submission channel and missing myPOS number. Click a bar to see the tickets behind it. PDF, Excel and CSV exports are written to the audit log.

Report maker: columns, conditions, grouping, sort, page orientation, chart; saved reports can be shared. Staff-only fields cannot be selected by partner users, also not through the API.

Printing uses real A4 pages: repeated table headings, page numbers, no blank trailing pages, always light on paper.

## Installing on phones (needs the https address)
**Android (Chrome):** open the address → **Install App** on the banner, or menu ⋮ → Install app.

**iPhone / iPad (Safari, iOS 16.4 or later):** open the address in Safari → Share → **Add to Home Screen** → open from the new icon → Profile → Turn on notifications. Other iPhone browsers are not supported for installing.

Camera scanning works in Chrome on Android. Safari has no built-in scanner, so on iPhone scan ticket QR codes with the Camera app or type the number.

## Administration
- **Admin › Workflow lists**: request methods, reject, transfer and no-ticket reasons, collaboration types. Format: `CODE | Label`, add `| off` to retire a value. Do not change a code that has been used.
- **Admin › Translations**: dictionary size and the English texts seen without a translation on this device. All translations are machine-written and unreviewed.
- **Admin › Branding**: the product name (`portalTitle`).
- **Server Manager › Network access**: addresses, tunnel, temporary link, **Reset app caches**.

## Decisions
| Decision | Why |
|---|---|
| Kept ASP.NET Core 9, Dapper, hosted workers | They do the job. Replacing them adds risk with no benefit |
| Server-Sent Events, not SignalR | No client library or download needed; signal only, no ticket data on the channel |
| Statuses in code, reasons in admin lists | Statuses were never configurable; a configurable state machine is a larger separate change |
| One portal address, no server-selection screen | Only one deployment exists, so a selection screen adds risk without benefit |
| No APK or IPA | The PWA covers the need; iOS private distribution needs Apple signing or device management |

## Cost and licensing
No new paid product or new dependency was added. Cloudflare Tunnel's free plan is enough for this use, but a domain has a yearly cost. SQL Server 2022 Express stays free, with a 10 GB limit per database.
