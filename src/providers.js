const i18n = require('./i18n');

const GOOGLE = 'Google Calendar';
const GOOGLE_API_URL = 'https://www.googleapis.com/calendar/v3';
const GOOGLE_OAUTH_URL = 'https://oauth2.googleapis.com';
const GOOGLE_SCOPE = [
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.app.created'
].join(' ');
const GOOGLE_WRITABLE_ROLES = ['owner', 'writer'];
const GOOGLE_RATE_LIMIT_REASONS = ['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded'];
const GOOGLE_DONE_COLOR = '8';
const GOOGLE_PAGE_SIZE = 250;
const TOKEN_LIFETIME_FALLBACK = 3600;
const STATUS_UNAUTHORIZED = 401;
const STATUS_FORBIDDEN = 403;
const STATUS_TOO_MANY_REQUESTS = 429;

function parseBody(response) {
  try {
    return response && response.response ? JSON.parse(response.response) : null;
  } catch {
    return null;
  }
}

function googleError(response) {
  const body = parseBody(response);
  const error = body && body.error;
  const reasons = error && Array.isArray(error.errors) ? error.errors.map((item) => item.reason) : [];
  if (!response || !response.code) {
    return i18n.fail('providerUnreachable', {provider: GOOGLE});
  }
  if (response.code === STATUS_UNAUTHORIZED) {
    return i18n.fail('authorizationExpired', {provider: GOOGLE});
  }
  if (response.code === STATUS_TOO_MANY_REQUESTS ||
    reasons.some((reason) => GOOGLE_RATE_LIMIT_REASONS.indexOf(reason) !== -1)) {
    return i18n.fail('providerRateLimit', {provider: GOOGLE});
  }
  if (response.code === STATUS_FORBIDDEN) {
    return i18n.fail('providerForbidden', {provider: GOOGLE});
  }
  if (error && typeof error === 'object' && error.message) {
    return i18n.failRaw(GOOGLE + ': ' + error.message);
  }
  if (typeof error === 'string') {
    return i18n.failRaw(GOOGLE + ': ' + (body.error_description || error));
  }
  return i18n.fail('providerStatus', {provider: GOOGLE, status: response.code});
}

function googleTokenRequest(form) {
  return {method: 'POST', url: GOOGLE_OAUTH_URL, path: '/token', form: form};
}

const googleOAuth = {
  authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  scope: GOOGLE_SCOPE,
  authorizeParams: {
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true'
  },

  codeRequest: (input) => googleTokenRequest({
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    code_verifier: input.verifier
  }),

  refreshRequest: (credentials) => googleTokenRequest({
    grant_type: 'refresh_token',
    refresh_token: credentials.refreshToken
  }),

  revokeRequest: (credentials) => ({
    method: 'POST',
    url: GOOGLE_OAUTH_URL,
    path: '/revoke',
    form: {token: credentials.refreshToken}
  }),

  parseToken: (body, previous) => {
    if (!body || !body.access_token) {
      i18n.fail('providerNoToken', {provider: GOOGLE});
    }
    const refreshToken = body.refresh_token ? String(body.refresh_token) : (previous && previous.refreshToken) || null;
    if (!refreshToken) {
      i18n.fail('providerNoRefreshToken', {provider: GOOGLE});
    }
    const lifetime = Number(body.expires_in) > 0 ? Number(body.expires_in) : TOKEN_LIFETIME_FALLBACK;
    return {
      accessToken: String(body.access_token),
      refreshToken: refreshToken,
      expiresAt: Date.now() + lifetime * 1000
    };
  }
};

function googleEventsPath(calendarId, eventId) {
  const path = '/calendars/' + encodeURIComponent(calendarId) + '/events';
  return eventId ? path + '/' + encodeURIComponent(eventId) : path;
}

function googleEvent(event) {
  const payload = {
    summary: event.title,
    description: event.description,
    location: event.location,
    status: 'confirmed',
    visibility: event.confidential ? 'private' : 'default',
    transparency: event.allDay ? 'transparent' : 'opaque',
    extendedProperties: {private: {youtrackIssue: event.issueId}},
    start: event.allDay ? {date: event.startDate} : {dateTime: event.start},
    end: event.allDay ? {date: event.endDate} : {dateTime: event.end}
  };
  if (event.done) {
    payload.colorId = GOOGLE_DONE_COLOR;
  }
  return payload;
}

const google = {
  id: 'google',
  name: GOOGLE,
  description: {
    de: 'Termine in einem Kalender deines Google-Kontos.',
    en: 'Events in a calendar of your Google account.'
  },
  settings: {clientId: 'googleClientId', clientSecret: 'googleClientSecret'},
  links: [
    {label: {de: 'Google Kalender öffnen', en: 'Open Google Calendar'}, url: 'https://calendar.google.com/'},
    {label: {de: 'Zugriff verwalten', en: 'Manage access'}, url: 'https://myaccount.google.com/connections'}
  ],
  supportsCalendarCreation: true,

  oauth: googleOAuth,
  fail: googleError,

  calendarsRequest: (pageToken) => {
    const query = {maxResults: String(GOOGLE_PAGE_SIZE), minAccessRole: 'writer'};
    if (pageToken) {
      query.pageToken = pageToken;
    }
    return {method: 'GET', url: GOOGLE_API_URL, path: '/users/me/calendarList', query: query};
  },

  parseCalendars: (body) => {
    const items = body && Array.isArray(body.items) ? body.items : [];
    return {
      calendars: items
        .filter((item) => !item.deleted && GOOGLE_WRITABLE_ROLES.indexOf(item.accessRole) !== -1)
        .map((item) => ({
          id: String(item.id),
          name: item.summaryOverride || item.summary || String(item.id),
          primary: item.primary === true
        })),
      nextPage: body && body.nextPageToken ? String(body.nextPageToken) : null
    };
  },

  accountName: (calendars) => {
    const primary = calendars.find((calendar) => calendar.primary);
    return primary ? primary.id : null;
  },

  createCalendarRequest: (name) => ({
    method: 'POST',
    url: GOOGLE_API_URL,
    path: '/calendars',
    payload: {summary: name}
  }),

  parseCalendar: (body) => ({
    id: String(body.id),
    name: body.summary || String(body.id),
    primary: false
  }),

  insertEventRequest: (calendarId, eventId, event) => ({
    method: 'POST',
    url: GOOGLE_API_URL,
    path: googleEventsPath(calendarId),
    query: {sendUpdates: 'none'},
    payload: Object.assign({id: eventId}, googleEvent(event))
  }),

  updateEventRequest: (calendarId, eventId, event) => ({
    method: 'PUT',
    url: GOOGLE_API_URL,
    path: googleEventsPath(calendarId, eventId),
    query: {sendUpdates: 'none'},
    payload: googleEvent(event)
  }),

  deleteEventRequest: (calendarId, eventId) => ({
    method: 'DELETE',
    url: GOOGLE_API_URL,
    path: googleEventsPath(calendarId, eventId),
    query: {sendUpdates: 'none'}
  })
};

const PROVIDERS = [google];

exports.all = () => PROVIDERS;

exports.find = (id) => PROVIDERS.find((provider) => provider.id === id) || null;

exports.isConfigured = (provider, settings) =>
  !!settings && !!settings[provider.settings.clientId] && !!settings[provider.settings.clientSecret];

exports.describe = (provider, lang, settings) => ({
  id: provider.id,
  name: provider.name,
  description: i18n.pick(lang, provider.description),
  configured: exports.isConfigured(provider, settings),
  supportsCalendarCreation: provider.supportsCalendarCreation
});

exports.links = (provider, lang) => provider.links.map((link) => ({
  label: i18n.pick(lang, link.label),
  url: link.url
}));
