# YouTrack Calendar Sync App

A YouTrack app that syncs issues to the personal calendar of their assignee: every user connects their own Google Calendar, picks the target calendar and decides whether issues appear as all-day events or as time blocks.

---

<div>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/youtrack-certified-partner-white.svg">
    <img src="docs/images/youtrack-certified-partner-black.svg" alt="YouTrack Certified Partner" align="middle">
  </picture>
  <img src="docs/images/spacer.png" width="40" height="1" alt="" align="middle">
  <img src="docs/images/youtrack-honored-app-creator.png" alt="Honored YouTrack App Creator" height="120" align="middle">
</div>

## YouTrack Apps, TeamCity Plugins & more

### J&J Ideenschmiede GmbH - Your Partner for JetBrains Solutions

We are **YouTrack Certified** and **TeamCity Certified** developers, specializing in custom solutions for JetBrains products.

👉🏼 Visit our [website](https://www.jj-ideenschmiede.de) to learn more about our services.

---

## Features

The app creates a calendar event for every issue that has a start date and keeps it up to date. Events are written to the calendar of the assignee, so everyone only sees their own work. Currently Google Calendar is supported; the calendar provider is encapsulated so that further providers can be added.

- Personal connection to the calendar in the YouTrack profile via sign-in at the provider (OAuth), no password or API key is entered in YouTrack
- Free choice of the target calendar per user, including creating a separate calendar such as "YouTrack" directly from the profile
- Time blocks: issues with a start time and an estimation become an event that starts at the start time and lasts as long as the estimation
- All-day events: issues with a date only, without an estimation or with time blocks switched off become all-day events, optionally spanning from a start to an end date
- Changes to the summary, dates, estimation, assignee and resolution are synced a few seconds after the issue changes
- Reassigned issues move to the calendar of the new assignee, deleted issues and issues without a start date are removed from the calendar
- Resolved issues stay unchanged, are marked as done or are removed, as each user prefers
- "Sync now" transfers all unresolved issues that are already assigned to you and skips those whose event is already up to date
- Field mapping per project with automatic detection of the start, end, estimation and assignee fields
- Every event carries the issue description with headings, lists and checklists and links back to its issue
- Optional AI summaries of long issue descriptions with Anthropic or OpenAI, configured by the administrator
- User interface in English and German, based on the user's YouTrack language

## Requirements

- YouTrack 2026.2 or later, reachable via HTTPS
- A Google Cloud project with the Google Calendar API enabled and an OAuth client of the type "Web application"

## Installation

1. Download the latest release from the JetBrains Marketplace
2. Go to the YouTrack Administration area
3. Navigate to Apps
4. Click "Upload app zip"
5. Select the downloaded zip file
6. Enter the Client ID and the Client secret in the settings of the app, see [Configuration](#configuration)
7. Attach the app to the projects whose issues should be synced, in the project settings under "Apps"
8. Every user connects their calendar in the YouTrack profile under "Calendar Sync"

## Configuration

### Google OAuth client (administrators)

Google only allows calendar access for registered OAuth clients, so every YouTrack installation needs its own client.

1. Create a project in the [Google Cloud console](https://console.cloud.google.com/) and enable the Google Calendar API
2. Configure the OAuth consent screen. For Google Workspace, the user type "Internal" is the simplest choice
3. Create an OAuth client of the type "Web application"
4. Add the redirect URI of your YouTrack installation as an authorized redirect URI. Every user finds the exact address in the YouTrack profile under "Calendar Sync" as long as the app is not set up yet
5. Enter the Client ID and the Client secret in the settings of the app in YouTrack

The app requests access to the list of calendars, to events and to calendars that it created itself.

> [!NOTE]
> While the consent screen has the user type "External" and the publishing status "Testing", Google lets sign-ins expire after seven days. Use "Internal" or publish the consent screen to avoid this.

### AI summaries (administrators, optional)

Without this, every event carries the full issue description. With a provider and an API key in the settings of the app, issue descriptions of 600 characters or more are replaced in the event by a short summary of the goal, the current state and the steps.

| Setting | Meaning |
| --- | --- |
| AI Provider | `Off`, `Anthropic` or `OpenAI` |
| Model | Empty for the recommended model (`claude-opus-5-6` or `gpt-6.3-astra`), or the API name of another model, for example a smaller one that is faster and cheaper. A model name of the other provider is ignored |
| API key | API key of the selected provider |
| Summary length | `Short` (about 400 characters), `Medium` (about 900, the default) or `Detailed` (about 1,800) |
| Additional instructions | Up to 1,000 characters added to the instructions for the summary, for example "List only the open steps" |

The title and the first 20,000 characters of the description of an issue are sent to the selected provider, and the usage is billed to the account of the API key. A summary is requested only when the title or the description changes, or after the provider, the model, the length or the additional instructions were changed. When an issue that already has a summary changes, the event keeps the previous summary at first and gets the new one about two minutes after the last change, so that several edits in a row lead to one request. If the provider cannot be reached, the event keeps the full description, the log of the app names the status and error code of the provider and the app asks again after ten minutes at the earliest. Per issue, at most 20 summaries are requested per day; further changes on that day show the full description.

### Fields (project administrators)

The project settings contain the tab "Calendar Sync" with the mapping of the fields that define the events.

| Field | Type | Description |
| --- | --- | --- |
| Start | date, date and time | Beginning of the event. Issues without a value are not synced. |
| End | date, date and time | Optional. All-day events span from the start to this date. |
| Estimation | period | Optional. Length of the time block. |
| Assignee | user | Users who get the event in their calendar. |

With "Hide the event details from others", the events of the project are marked as private: people an assignee shares their calendar with only see that the time is taken, while people who may edit that calendar still see everything. The option applies to an event the next time its issue is synced.

The app detects the fields automatically and uses the detected fields until the mapping is saved. Periods are converted with 8 hours per day and 5 days per week. Estimations of more than one working day become all-day events that span the matching number of days.

### Calendar (users)

Each user connects their calendar in the YouTrack profile under "Calendar Sync", selects the target calendar and switches the sync on. Events are only created for issues that are assigned to the user and visible to them.

The app stores the authorization for the calendar with the user in YouTrack, so it is part of the database and its backups. It is never sent to the browser or written to the logs. Disconnecting the calendar revokes the authorization at the provider and deletes it in YouTrack.

Disconnecting the calendar or switching the sync off stops the sync. Events that were already created stay in the calendar. If you use a separate calendar for YouTrack, you can remove them all at once by deleting that calendar.

> [!NOTE]
> Always install updates over the existing app. Deleting the app removes the connected calendars and the link between issues and their events in YouTrack.

## Development

> [!NOTE]
> You need Node.js 22.18 or newer and npm to install, build, and pack the app.

The app is written in TypeScript throughout:

| Path | Content |
|---|---|
| `src/backend` | HTTP handlers, workflow rules and the sync engine, typed with `@jetbrains/youtrack-workflow-types`. `tsc` compiles them to the CommonJS scripts that YouTrack runs. |
| `src/backend/model.ts` | Types of the API between backend and widgets, used by both sides. |
| `src/widgets` | React widgets for the profile and the project settings. |
| `test` | Unit tests that run against the compiled backend. |

You can clone this repository and build the app locally. Install the dependencies and build the app using:

```bash
npm install
```

After that, you can run the following command to build the app:

```bash
npm run build
```

`npm run build` type-checks the widgets, the backend and the tests, bundles the widgets and compiles the backend into `dist`, and validates the app package. The unit tests for the events and the sync run with:

```bash
npm test
```

If you want to pack the app for distribution, you can use:

```bash
npm run pack
```

To upload the app to a YouTrack instance, set the host and a permanent token and run the upload:

```bash
export YOUTRACK_HOST="https://youtrack.example.com"
export YOUTRACK_TOKEN="<token>"
npm run upload
```

## Help & Support

If you have any questions or need support, feel free to reach out to us via [e-mail](mailto:support@jj-ideenschmiede.de) or visit our [website](https://www.jj-ideenschmiede.de).
