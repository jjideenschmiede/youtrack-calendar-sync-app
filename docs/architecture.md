# Architecture

How the sync between YouTrack and Google Calendar is built, and why. Setup and usage are described in the [README](../README.md).

## Overview

The sync runs in one direction only: YouTrack is the source, the calendar is the target. Nothing is read back from the calendar, so a change made to an event in Google Calendar is overwritten the next time the content of the issue changes.

Every user connects their own calendar. An issue with several assignees therefore produces one event per assignee, each in that person's calendar and written with that person's authorization.

The whole backend runs inside YouTrack as an app: workflow rules and HTTP handlers in `src/backend`, compiled to CommonJS. There is no server of our own and no background job. All HTTP calls to Google and to the AI provider are synchronous calls from the YouTrack scripting runtime.

```text
issue changes ──> sync.ts, summary.ts ──────┐
issue removed ──> removal.ts ───────────────┤
"Sync now" ─────> account.ts (HTTP) ────────┴──> engine.ts ──> events.ts     builds the event (pure)
                                                     │
                                                     ├──────> summaries.ts  optional AI summary
                                                     │
                                                     └──────> common.ts ──> providers.ts ──> Google Calendar API
                                                              tokens, HTTP   requests, parsing
```

## Modules

| File | Responsibility |
|---|---|
| `sync.ts` | Workflow rule that reacts to issue changes and schedules the sync. |
| `summary.ts` | Workflow rule that schedules the renewal of the AI summary after the changes of an issue have settled. |
| `removal.ts` | Workflow rule that removes the events of a deleted issue. |
| `engine.ts` | Decides per issue and assignee whether an event is created, updated, moved or deleted, and keeps the link between issue and event. |
| `events.ts` | Turns the values of an issue into a provider-neutral event. Uses no YouTrack API, which is why it can be unit-tested directly. |
| `providers.ts` | The calendar provider: OAuth endpoints, request descriptions and response parsing. It sends nothing itself. |
| `common.ts` | Sends the requests, manages the tokens, reads and writes accounts, preferences and field mappings. |
| `summaries.ts` | AI summaries of long descriptions with Anthropic or OpenAI. |
| `account.ts`, `project.ts` | HTTP endpoints for the profile widget and the project settings widget. |
| `planning.ts` | Finds the issues of a project that "Sync now" has to transfer for a user. |
| `model.ts` | Types of the API between backend and widgets, used by both sides. |

## Where the state lives

All state is stored in extension properties in YouTrack, declared in `entity-extensions.json`. This is why deleting the app loses the connections and the link between issues and events, while an update over the existing app keeps them.

| Entity | Property | Content |
|---|---|---|
| User | `calendarSyncAccount` | Provider, account name, flag `needsReconnect` |
| User | `calendarSyncCredentials` | Access token, refresh token, expiry. Never sent to the browser or the logs. |
| User | `calendarSyncPreferences` | Sync on or off, target calendar, time blocks, handling of resolved issues |
| Issue | `calendarSyncEvents` | Per assignee login: provider, calendar, event ID and the fingerprint of the event that was last written |
| Issue | `calendarSyncSummary` | Cached AI summary with its fingerprint, last failure and the request count of the day |
| Project | `calendarSyncMapping` | Saved field mapping and the option for private events |
| Project | `calendarSyncActive` | Marks a project in which an issue was synced or the mapping was saved |

## Triggers

### Issue changes

`sync.ts` reacts to changes of reported issues that can affect the event: summary, description, project, resolution, visibility and the mapped fields. Other changes do not start a sync.

The rule itself only schedules an asynchronous function five seconds later with the issue as deduplication key. A newer call with the same key replaces the pending one and starts the delay again, so several changes in quick succession lead to one sync (YouTrack Developer Portal, "Asynchronous Functions", checked on 2026-12-31).

With an AI provider configured and a description long enough for a summary, a second rule in `summary.ts` schedules a call two minutes later under its own key. The first call never replaces a summary that already exists, the second one does. See [AI summaries](#ai-summaries).

The second call lives in its own rule because YouTrack allows only one `invokeAsync` call per execution of a rule action; a second one fails with "Only one async call per function is allowed" and the change of the issue is rejected (seen on YouTrack 2026.3 on 2027-01-01, not mentioned in the Developer Portal).

A change of the visibility is a trigger because an event is only written for an assignee who can see the issue. Without it, an issue that was hidden from its assignee would keep its event.

### Deleted issues

Once an issue is removed, its extension properties are gone. `removal.ts` therefore copies `calendarSyncEvents` into the rule context while the issue still exists and deletes the events asynchronously from that copy.

### "Sync now"

"Sync now" transfers the unresolved issues with a start date that are assigned to the current user. It is driven by the browser in small requests, because one handler call in YouTrack has a time limit:

1. `POST account/resync/plan` renews the access token if it would expire within 20 minutes and returns the issues of all projects marked with `calendarSyncActive` that need a sync, plus the number of issues that are already up to date.
2. The widget then asks every other project the user can see for its planned issues at `project/plan`. That endpoint only answers where the app is attached. This finds projects whose mapping was never saved and in which no issue has changed since the app was attached.
3. The widget syncs the returned issues in parallel, one issue per request to `account/resync/run`, and at most 500 issues in total.

The plan leaves out every issue whose event is already up to date. `engine.isUpToDate` builds the event the same way the sync does and compares its fingerprint with the stored one, without calling the calendar or the AI provider. An issue counts as changed when the fingerprint differs, the user chose another calendar, an event is missing or superfluous, or a summary is due. When nothing changed, "Sync now" therefore ends after the plan instead of sending one request per issue. The check has a budget of five seconds per plan; issues that are reached after that are planned without the check, as before.

Reasons for this shape:

- One issue per request, so that a slow AI summary cannot push a request over the time limit.
- The number of parallel requests adapts (`src/widgets/common/resync.ts`). A run starts with six, adds one for every quick answer up to twenty, and goes back to six when an answer takes more than three times as long as the fastest one so far. This keeps the load on a slow YouTrack server at the starting level and uses a fast one fully.
- Google allows 600 requests per minute for one user of a Cloud project, counted in a sliding window, and answers `403` or `429` beyond that ([Calendar API quotas](https://developers.google.com/workspace/calendar/api/guides/quotas), checked on 2026-12-31). In practice Google throttles the creation of events much earlier: in a measurement on 2027-01-01 against a real Google account, about 100 inserts within 30 seconds went through with three parallel requests, and the following ones were rejected as too many requests. Over a whole run about three new events per second were created. `account/resync/run` therefore reports a rate limit separately from other failures. The widget then halves the parallel requests and tries the issue again up to four times, waiting 2, 4, 8 and 16 seconds.
- This limit of Google, not the app, decides how long a first sync takes. In the measurement the run of 250 new events took 82 seconds and finished without a failed issue, with 120 requests that had to be repeated. The version before, three parallel requests without a retry, reported 153 of 261 issues as failed in its first run and needed five runs for all events. More parallel requests do not make a first sync faster.
- The first issue of every project that is not marked as active yet is synced before the others, because each of these requests marks the project and parallel requests would write to the same project at the same time.
- The starting number, the maximum and the threshold for slow answers were chosen from a simulation. The measurement on a local YouTrack instance confirmed that the run completes, but not that these values are the best ones: Google's limit was reached before the maximum mattered. Not verified: the behaviour on a slow or remote YouTrack server.
- The token is renewed before the run, so that the parallel requests do not all renew it at the same time.
- `project/plan` is a `GET` and must not write. YouTrack rejects a `GET` handler that changes data, so the project is marked as active when one of its issues is synced, not when it is planned.
- `account/resync/run` only syncs the event of the current user and leaves the entries of other assignees untouched.
- The widget still asks every project that is not marked as active, one request per project, ten at a time. There is no way to list the projects an app is attached to, so these requests cannot be replaced by one.

## Sync of one issue

`engine.syncIssue` handles one issue for all users involved. The users are the current assignees plus everyone who still has an entry in `calendarSyncEvents`. The second group is what moves an event: a former assignee is no longer a target, so their event is deleted in the same run in which the new assignee gets theirs.

For each user the engine works out the event that should exist:

- An event is wanted when the user is an assignee, has a connected calendar, has switched the sync on, can see the issue, and the issue has a start date. Resolved issues are skipped when the user chose to remove them.
- If an event exists but is no longer wanted, or belongs to another calendar or provider than the one the user uses now, it is deleted.
- If the fingerprint of the wanted event equals the stored one, nothing is sent. The fingerprint covers the calendar and every field that is written, so most runs end without a call to Google.
- Otherwise the event is inserted or updated and the entry is stored.

A failure for one user is logged and counted, and that user's entry stays as it was. The other users of the same issue are still synced, and the failed one is tried again with the next change or "Sync now".

### Event identity

The first event for an issue and a user gets an ID derived from the issue ID and the login, hex-encoded. This makes the insert repeatable:

- If the insert answers `409 Conflict`, an event with this ID already exists, for example because the stored link was lost. The engine updates it instead of creating a duplicate.
- If the update answers `404` or `410`, the user deleted the event in the calendar. The engine then inserts a new event with a fresh ID, the derived one plus a timestamp, and stores that ID. The old ID is not reused because the code expects Google to keep the ID of a deleted event reserved. Not verified: this behaviour of Google was not checked again for this document.

Deletes tolerate `404` and `410`, an event that is already gone counts as deleted.

### From issue to event

`events.ts` builds the event without knowing the provider:

- **Time block:** the start field has a time, the user allows time blocks, and the estimation is between one minute and one working day. The event starts at the start time and lasts as long as the estimation.
- **All-day event:** everything else. It spans from the start to the end date, or as many days as the estimation needs, capped at 366 days.
- Periods are converted with 8 hours per day and 5 days per week.
- A date field is read as a calendar day in UTC, a date and time field in the time zone of the user.
- The description is converted from Markdown to the small set of HTML that the calendar shows, limited to 7,500 characters and cut at a block boundary. Links are kept only for `http`, `https` and `mailto` addresses.

## Calendar provider

`providers.ts` describes Google Calendar behind the `Provider` interface. A provider returns request descriptions (`ApiRequest`) and parses responses; `common.ts` sends them and adds the authorization. A further provider is a second object in the `PROVIDERS` list and needs no change in the engine.

What the Google provider sets on every event:

- `sendUpdates=none`, so Google sends no notification mails for created, changed or deleted events.
- All-day events are marked as free, time blocks as busy.
- Events of a project with private events get the visibility `private`.
- Events of resolved issues that the user wants marked get a check mark in the title and a grey colour.
- The issue ID is stored in the private extended properties of the event.

Only calendars the user may write to are offered as a target. The profile shows the stored name of the target calendar and loads the list from the provider only when the user opens the selection. Saving the preferences checks the calendar at the provider only when another calendar was chosen.

## Authorization

Google only allows calendar access for registered OAuth clients, so every YouTrack installation brings its own client ID and secret in the app settings, and every user signs in themselves.

The sign-in is the authorization code flow with PKCE:

1. The profile widget creates the verifier and the state and asks the backend for the authorization parameters. The client secret stays in the backend.
2. The provider redirects to the `oauth-callback` widget. The backend only accepts a redirect address that matches the path of this widget.
3. The callback page hands the code to the profile page, which sends it with the verifier to the backend. The backend exchanges it for the tokens and stores them with the user.

YouTrack serves the pages of an app isolated from its own origin. The callback page therefore cannot recognize the profile page by its origin. It passes the code to the window that opened it, or through a `BroadcastChannel`, and the profile page only accepts a message that carries the state it created. If neither way works, the callback page shows the code for manual entry.

Tokens are handled in `common.call`:

- The access token is renewed one minute before it expires.
- A `401` from the calendar leads to one forced renewal and one retry.
- If the renewal is rejected, or the retry fails with `401` again, the account is flagged with `needsReconnect`. From then on the calendar is not called for this user until they connect again, so a revoked authorization is not retried on every issue change.
- Connecting another account than before resets the preferences, including the target calendar. Reconnecting the same account keeps them.

## AI summaries

The summary is requested at most once per sync of an issue and reused for all its assignees. It is cached on the issue with a fingerprint of the provider, model, length, additional instructions, title and description, so a new summary is only requested when one of these changes.

`engine.syncIssue` takes a mode for the summary:

- `defer`, used by the sync five seconds after a change: if a summary of an older version exists, the event keeps it and nothing is requested. Without an older summary, the summary is requested right away.
- `request`, used by the call two minutes after the last change and by "Sync now": a summary that is due is requested.

This turns a series of edits, for example ticking several checkboxes in the description, into one request to the AI provider and one update of the event instead of one of each per edit. If the delayed call is lost, the next change or "Sync now" requests the summary, because the plan treats an issue with a due summary as changed. The limits are described in the README: descriptions from 600 characters, a retry after ten minutes at the earliest, and at most 20 requests per issue and day. Whenever no summary is available, the event carries the full description; a failed summary never stops the sync.

## Tests

The tests in `test` run against the compiled backend with a fake of the YouTrack scripting API (`test/support.ts`). `events.test.ts` covers the event building, `engine.test.ts` the sync, the tokens and the summaries.
