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
- "Sync now" transfers all unresolved issues that are already assigned to you
- Field mapping per project with automatic detection of the start, end, estimation and assignee fields
- Every event carries the issue description with headings, lists and checklists and links back to its issue
- Optional AI summaries of long issue descriptions with Anthropic or OpenAI, configured by the administrator
- User interface in English and German, based on the user's YouTrack language

## Requirements

- YouTrack 2026.2 or later, reachable via HTTPS
- A Google Cloud project with the Google Calendar API enabled and an OAuth client of the type "Web application"

## Installation

1. Upload the app zip in the YouTrack Administration area under Apps
2. Enter the Client ID and Client secret in the settings of the app, see [Configuration](#configuration)
3. Attach the app to the projects whose issues should be synced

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
|---|---|
| AI Provider | `Off`, `Anthropic` or `OpenAI` |
| Model | Empty for the recommended model (`claude-opus-5-6` or `gpt-6.3-astra`), or the API name of another model |
| API key | API key of the selected provider |

The title and description of an issue are sent to the selected provider, and the usage is billed to the account of the API key. A summary is requested only when the title or the description changes. If the provider cannot be reached, the event keeps the full description.

### Fields (project administrators)

The project settings contain the tab "Calendar Sync" with the mapping of the fields that define the events.

| Field | Type | Description |
| --- | --- | --- |
| Start | date, date and time | Beginning of the event. Issues without a value are not synced. |
| End | date, date and time | Optional. All-day events span from the start to this date. |
| Estimation | period | Optional. Length of the time block. |
| Assignee | user | Users who get the event in their calendar. |

The app detects the fields automatically and uses the detected fields until the mapping is saved. Periods are converted with 8 hours per day and 5 days per week. Estimations of more than one working day become all-day events that span the matching number of days.

### Calendar (users)

Each user connects their calendar in the YouTrack profile under "Calendar Sync", selects the target calendar and switches the sync on. Events are only created for issues that are assigned to the user and visible to them.

Disconnecting the calendar or switching the sync off stops the sync. Events that were already created stay in the calendar. If you use a separate calendar for YouTrack, you can remove them all at once by deleting that calendar.

> [!NOTE]
> Always install updates over the existing app. Deleting the app removes the connected calendars and the link between issues and their events in YouTrack.

## Development

> [!NOTE]
> You need to have Node.js and npm installed to install, build, and pack the app.

Install the dependencies:

```bash
npm install
```

Build and validate the app:

```bash
npm run build
```

Run the tests and the linter:

```bash
npm test
npm run lint
```

Pack the app for distribution:

```bash
npm run pack
```

## Help & Support

If you have any questions or need support, feel free to reach out to us via [e-mail](mailto:support@jj-ideenschmiede.de) or visit our [website](https://www.jj-ideenschmiede.de).
