import type {Response} from '@jetbrains/youtrack-scripting-api/http';
import type {CalendarEvent} from './events';
import * as i18n from './i18n';
import type {Language, Localized} from './i18n';
import {record} from './model';
import type {AccountLink, CalendarInfo, ProviderInfo, Settings} from './model';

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

export type ProviderResponse = Response | null | undefined;

export interface ApiRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  url: string;
  path: string;
  query?: Record<string, string>;
  form?: Record<string, string | null | undefined>;
  payload?: unknown;
}

export interface Credentials {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface AuthorizationCode {
  code: string;
  verifier: string | null;
  redirectUri: string;
}

export interface CalendarPage {
  calendars: CalendarInfo[];
  nextPage: string | null;
}

export interface OAuthClient {
  authorizeUrl: string;
  scope: string;
  authorizeParams: Record<string, string>;
  codeRequest(input: AuthorizationCode): ApiRequest;
  refreshRequest(credentials: Credentials): ApiRequest;
  revokeRequest?(credentials: Credentials): ApiRequest;
  parseToken(body: unknown, previous: Credentials | null): Credentials;
}

export interface Provider {
  id: string;
  name: string;
  description: Localized;
  settings: {clientId: keyof Settings; clientSecret: keyof Settings};
  links: {label: Localized; url: string}[];
  supportsCalendarCreation: boolean;
  oauth: OAuthClient;
  fail(response: ProviderResponse): never;
  calendarsRequest(pageToken: string | null): ApiRequest;
  parseCalendars(body: unknown): CalendarPage;
  accountName(calendars: CalendarInfo[]): string | null;
  createCalendarRequest(name: string): ApiRequest;
  parseCalendar(body: unknown): CalendarInfo;
  insertEventRequest(calendarId: string, eventId: string, event: CalendarEvent): ApiRequest;
  updateEventRequest(calendarId: string, eventId: string, event: CalendarEvent): ApiRequest;
  deleteEventRequest(calendarId: string, eventId: string): ApiRequest;
}

interface GoogleErrorDetails {
  message?: string;
  errors?: {reason?: string}[];
}

interface GoogleErrorBody {
  error: string | GoogleErrorDetails | null;
  error_description: string;
}

interface GoogleTokenBody {
  access_token: unknown;
  refresh_token: unknown;
  expires_in: unknown;
}

interface GoogleCalendar {
  id: unknown;
  summary?: string;
  summaryOverride?: string;
  primary?: unknown;
  deleted?: unknown;
  accessRole?: string;
}

interface GoogleCalendarList {
  items: GoogleCalendar[];
  nextPageToken: unknown;
}

interface GoogleEventPayload {
  summary: string;
  description: string;
  location: string;
  status: string;
  visibility: string;
  transparency: string;
  extendedProperties: {private: {youtrackIssue: string}};
  start: {date: string} | {dateTime: string};
  end: {date: string} | {dateTime: string};
  colorId?: string;
}

function parseBody(response: ProviderResponse): unknown {
  try {
    return response && response.response ? JSON.parse(response.response) : null;
  } catch {
    return null;
  }
}

function googleError(response: ProviderResponse): never {
  const body = record<GoogleErrorBody>(parseBody(response));
  const error = body.error;
  const details = typeof error === 'object' && error !== null ? error : null;
  const reasons = details && Array.isArray(details.errors) ? details.errors.map((item) => item.reason) : [];
  if (!response || !response.code) {
    return i18n.fail('providerUnreachable', {provider: GOOGLE});
  }
  if (response.code === STATUS_UNAUTHORIZED) {
    return i18n.fail('authorizationExpired', {provider: GOOGLE});
  }
  if (response.code === STATUS_TOO_MANY_REQUESTS ||
    reasons.some((reason) => GOOGLE_RATE_LIMIT_REASONS.indexOf(String(reason)) !== -1)) {
    return i18n.fail('providerRateLimit', {provider: GOOGLE});
  }
  if (response.code === STATUS_FORBIDDEN) {
    return i18n.fail('providerForbidden', {provider: GOOGLE});
  }
  if (details && details.message) {
    return i18n.failRaw(GOOGLE + ': ' + details.message);
  }
  if (typeof error === 'string') {
    return i18n.failRaw(GOOGLE + ': ' + (body.error_description || error));
  }
  return i18n.fail('providerStatus', {provider: GOOGLE, status: response.code});
}

function googleTokenRequest(form: Record<string, string | null | undefined>): ApiRequest {
  return {method: 'POST', url: GOOGLE_OAUTH_URL, path: '/token', form: form};
}

const googleOAuth: OAuthClient = {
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
    const token = record<GoogleTokenBody>(body);
    if (!token.access_token) {
      i18n.fail('providerNoToken', {provider: GOOGLE});
    }
    const refreshToken = token.refresh_token ? String(token.refresh_token) : (previous && previous.refreshToken) || null;
    if (!refreshToken) {
      return i18n.fail('providerNoRefreshToken', {provider: GOOGLE});
    }
    const lifetime = Number(token.expires_in) > 0 ? Number(token.expires_in) : TOKEN_LIFETIME_FALLBACK;
    return {
      accessToken: String(token.access_token),
      refreshToken: refreshToken,
      expiresAt: Date.now() + lifetime * 1000
    };
  }
};

function googleEventsPath(calendarId: string, eventId?: string): string {
  const path = '/calendars/' + encodeURIComponent(calendarId) + '/events';
  return eventId ? path + '/' + encodeURIComponent(eventId) : path;
}

function googleEvent(event: CalendarEvent): GoogleEventPayload {
  const payload: GoogleEventPayload = {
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

const google: Provider = {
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
    const query: Record<string, string> = {maxResults: String(GOOGLE_PAGE_SIZE), minAccessRole: 'writer'};
    if (pageToken) {
      query.pageToken = pageToken;
    }
    return {method: 'GET', url: GOOGLE_API_URL, path: '/users/me/calendarList', query: query};
  },

  parseCalendars: (body) => {
    const list = record<GoogleCalendarList>(body);
    const items = Array.isArray(list.items) ? list.items : [];
    return {
      calendars: items
        .filter((item) => !item.deleted && GOOGLE_WRITABLE_ROLES.indexOf(String(item.accessRole)) !== -1)
        .map((item) => ({
          id: String(item.id),
          name: item.summaryOverride || item.summary || String(item.id),
          primary: item.primary === true
        })),
      nextPage: list.nextPageToken ? String(list.nextPageToken) : null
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

  parseCalendar: (body) => {
    const calendar = record<GoogleCalendar>(body);
    return {
      id: String(calendar.id),
      name: calendar.summary || String(calendar.id),
      primary: false
    };
  },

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

const PROVIDERS: Provider[] = [google];

export function all(): Provider[] {
  return PROVIDERS;
}

export function find(id: unknown): Provider | null {
  return PROVIDERS.find((provider) => provider.id === id) || null;
}

export function isConfigured(provider: Provider, settings: Settings): boolean {
  return !!settings && !!settings[provider.settings.clientId] && !!settings[provider.settings.clientSecret];
}

export function describe(provider: Provider, lang: Language, settings: Settings): ProviderInfo {
  return {
    id: provider.id,
    name: provider.name,
    description: i18n.pick(lang, provider.description),
    configured: isConfigured(provider, settings),
    supportsCalendarCreation: provider.supportsCalendarCreation
  };
}

export function links(provider: Provider, lang: Language): AccountLink[] {
  return provider.links.map((link) => ({
    label: i18n.pick(lang, link.label),
    url: link.url
  }));
}
