# Projects, Chat and Ticket collaboration (Phases 1-3)

## Research references (interaction patterns used)
- Slack Help: [threads](https://slack.com/intl/en-gb/help/articles/115000769927-Use-threads-to-organise-discussions-Use-threads-to-organize-discussions-), [unreads](https://slack.com/help/articles/226410907-View-all-your-unread-messages), [keyboard navigation](https://slack.com/help/articles/115003340723-Navigate-Slack-with-your-keyboard), [notifications](https://slack.com/help/articles/360025446073-Guide-to-Slack-notifications): channel/DM split, unread badges and a "new" divider, hover message action toolbar, replies kept in a side thread.
- Atlassian docs: [using a board](https://confluence.atlassian.com/agile063/using-a-board-600867581.html), [viewing an issue](https://confluence.atlassian.com/agile066/viewing-an-issue-720407782.html), [issue detail view](https://confluence.atlassian.com/gsgtest/configuring-the-issue-detail-view-814190301.html): columns map to workflow status, card click opens a detail view with editable fields, comments and history; dragging transitions status.
- Original RiskSphere choices: blocked tickets stay in the In progress column with a flag; every drag has a labelled "Move to..." select; ticket links in chat resolve to a per-viewer preview.

## Permissions
| Who | Chat | Projects / tickets |
|---|---|---|
| Viewer-only (all roles = VIEWER) | read channels they are in; cannot post, upload, create channels/DMs/tickets | read only; cannot comment or change tickets, even when assigned (this tightens the old rule that let an assignee execute a Task) |
| Other roles | post, thread, edit/delete own messages | members of a project work on tickets |
| Owner / GRC Admin | manage public channels | create/administer projects (settings, members, channel link) but **read a private project only if they are a member** |
| Project manager | | members, settings, any ticket in the project, cancel/reopen |
| Project member | | create tickets; edit/transition tickets they created, are assigned, or that are unassigned; comment |
| Channel manager | members, rename, archive, **remove any message** (shown as "Removed by a channel manager") | |
| COMPLIANCE_MANAGER | | keeps existing Task management on tasks that are not in a private project they do not belong to |

Private projects: tickets, comments, activity, and chat previews are invisible (404) to non-members. Assignees of private-project tickets must be project members.
Existing Tasks (no project) behave as before. `REVIEW` is a new status (In progress -> Review -> Done); in task summaries it counts as in progress.

## Real time
Server-Sent Events (`GET /organizations/:id/chat/stream`), no new dependency. Bearer-authenticated at connect; every event re-checks channel membership and active membership; the stream closes on token expiry, session end or access loss. Events are hints; clients re-fetch over REST. After any reconnect the client reloads missed messages by `seq`. Messages are saved before the 201 is returned; clients send a UUID `clientId` (unique per channel+author) so retries never duplicate.

## Ticket <-> chat
Create from a message: source access and target-project access are checked separately; the server never copies message text (only the title/excerpt the user typed). If the target audience is wider than a private/direct source, `acknowledgeAudience` is required. Tickets store `sourceChannelId/sourceMessageId`; the message shows a ticket chip and a thread reply. A project can be connected to a channel; automated posts contain only the ticket key and event (no title), max 5 per project per minute, no repeats within 10 s.

## Migration and startup
```bash
pnpm install
pnpm --filter @risksphere/api exec prisma migrate deploy   # applies 20261207000000_add_projects_and_chat (additive only)
pnpm dev
```
Optional env: `CHAT_STORAGE_ROOT` (defaults to `apps/api/uploads/chat`). Chat attachments: 10 MB, 5 per message, allow-listed types, download only through the authenticated endpoint.

Database-backed tests: `INTEGRATION_DATABASE_URL=<scratch db with the schema> pnpm --filter @risksphere/api test`.

## Known limits
- In-process event bus and rate limiter: one API instance only (use Postgres LISTEN/NOTIFY or Redis to scale out).
- Membership ids on the new tables are plain columns (no FK); isolation is enforced by services.
- Existing migration `20260814021000_fix_compliance_index_names` fails on a brand-new empty database (predates this work).
