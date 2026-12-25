# YouTrack Calendar Sync App

A YouTrack app that syncs issues to the personal Google Calendar of their assignees. The backend runs inside YouTrack as workflow rules and HTTP handlers, the user interface consists of React widgets.

## Commands

- `npm run build`: type-checks widgets, backend and tests, builds everything into `dist` and validates the app package
- `npm run lint`: checks the code with ESLint
- `npm test`: compiles the backend and runs the unit tests against it
- `npm run pack`: packs `dist` into the zip for distribution

## Rules

- This repository is mirrored to a public GitHub repository. Write nothing about customers or internal infrastructure into code, docs or commit messages.
- A `GET` handler must not write to an entity or an extension property, YouTrack rejects it.
- One handler call in YouTrack has a time limit. Keep the work per request small, long runs are split up by the widget.
- Tokens and API keys never go to the browser or into the logs.

## Documentation

- `docs/architecture.md`: read before changing the sync, the event building, the calendar provider or the authorization
