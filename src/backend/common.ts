import * as http from '@jetbrains/youtrack-scripting-api/http';
import type {Connection, Response} from '@jetbrains/youtrack-scripting-api/http';
import type {BaseHttpContext, HttpMethod, ProjectHttpContext} from '@jetbrains/youtrack-scripting-api/apps';
import type {Project, User} from '@jetbrains/youtrack-scripting-api/entities';
import * as providers from './providers';
import type {ApiRequest, Credentials, Provider, ProviderResponse} from './providers';
import * as i18n from './i18n';
import type {Language} from './i18n';
import {MAPPING_KEYS, parseJson, record, resolvedMode} from './model';
import type {
  AccountStatus, CalendarInfo, FieldMapping, FieldType, JsonRecord, MappingKey, OAuthAuthorization, Preferences,
  ProjectField, Settings
} from './model';

export const LOG_PREFIX = 'calendar-sync: ';
const OAUTH_CALLBACK_PATTERN = /^https?:\/\/[^\s?#]+\/api\/appResources\/[^\s?#/]+\/widgets\/oauth-callback\/index\.html$/;
const REFRESH_MARGIN = 60 * 1000;
const STATUS_OK = 200;
const STATUS_BAD_REQUEST = 400;
const LONG_RUN_MARGIN = 20 * 60 * 1000;
const REFRESH_REJECTED = [400, 401];
const STATUS_UNAUTHORIZED = 401;
const MAX_CALENDAR_PAGES = 4;
const MAX_NAME_LENGTH = 120;
const SPENT_TIME_FIELD = 'Spent time';
const MAPPING_TYPES: Record<MappingKey, FieldType[]> = {
  start: ['date', 'dateTime'],
  end: ['date', 'dateTime'],
  estimation: ['period'],
  assignee: ['user']
};

export type GlobalContext = BaseHttpContext<Settings>;
export type ProjectContext = ProjectHttpContext<Settings>;

export interface Endpoint<TContext> {
  scope: 'global' | 'project';
  method: HttpMethod;
  path: string;
  permissions?: string[];
  handle(ctx: TContext): void;
}

export interface Handler<TContext> {
  endpoints: Endpoint<TContext>[];
}

export interface StoredAccount {
  provider?: string;
  name?: string | null;
  needsReconnect?: boolean;
  connectedAt?: number;
}

export interface Connected {
  account: StoredAccount;
  provider: Provider;
}

export interface ApiResult {
  code: number;
  body: JsonRecord;
}

export interface ProjectMapping {
  fields: ProjectField[];
  mapping: FieldMapping;
  detected: FieldMapping;
  saved: boolean;
  types: Record<string, FieldType>;
  confidential: boolean;
}

type StoredMapping = Partial<FieldMapping> & {saved?: boolean; confidential?: boolean};

export function respond(ctx: GlobalContext, produce: (lang: Language) => unknown): void {
  let lang: Language = 'en';
  try {
    lang = i18n.language(ctx);
    ctx.response.json(produce(lang));
  } catch (e) {
    const details = i18n.errorDetails(e);
    console.error(LOG_PREFIX + i18n.errorMessage('en', e) + (details.stack ? '\n' + details.stack : ''));
    ctx.response.json({error: i18n.errorMessage(lang, details.i18nKey || details.isPublic ? e : null)});
  }
}

export function requestBody(ctx: GlobalContext): JsonRecord {
  try {
    return record(ctx.request.json());
  } catch {
    return i18n.fail('invalidBody');
  }
}

function isGuest(user: User | null | undefined): boolean {
  return !user || user.login === 'guest';
}

export function requireUser(user: User | null | undefined): User {
  if (!user || isGuest(user)) {
    return i18n.fail('guestNotAllowed');
  }
  return user;
}

export function findProvider(id: unknown): Provider {
  const provider = providers.find(id);
  if (!provider) {
    return i18n.fail('unknownProvider', typeof id === 'string' ? {provider: id} : {});
  }
  return provider;
}

export function readAccount(user: User | null | undefined): Connected | null {
  if (!user || isGuest(user)) {
    return null;
  }
  const account = parseJson<StoredAccount>(user.extensionProperties.calendarSyncAccount);
  const provider = account ? providers.find(account.provider) : null;
  return account && provider ? {account: account, provider: provider} : null;
}

function readCredentials(user: User): Credentials | null {
  return parseJson<Credentials>(user.extensionProperties.calendarSyncCredentials);
}

export function readPreferences(user: User): Preferences {
  const stored = parseJson<Partial<Preferences>>(user.extensionProperties.calendarSyncPreferences) || {};
  return {
    enabled: stored.enabled === true && !!stored.calendarId,
    calendarId: stored.calendarId || null,
    calendarName: stored.calendarName || null,
    timeBlocks: stored.timeBlocks !== false,
    resolved: resolvedMode(stored.resolved)
  };
}

export function accountStatus(user: User, lang: Language, settings: Settings): AccountStatus {
  const connection = readAccount(user);
  return {
    providers: providers.all().map((provider) => providers.describe(provider, lang, settings)),
    account: connection ? {
      provider: connection.provider.id,
      providerName: connection.provider.name,
      name: connection.account.name || null,
      needsReconnect: connection.account.needsReconnect === true,
      links: providers.links(connection.provider, lang)
    } : null,
    preferences: readPreferences(user)
  };
}

function encodeForm(form: Record<string, string | null | undefined>): string {
  return Object.keys(form)
    .filter((key) => form[key] !== null && form[key] !== undefined)
    .map((key) => encodeURIComponent(key) + '=' + encodeURIComponent(String(form[key])))
    .join('&');
}

export function execute(request: ApiRequest, authorize: (connection: Connection) => void): Response {
  const connection = new http.Connection(request.url);
  connection.addHeader('Accept', 'application/json');
  authorize(connection);
  const query = request.query || {};
  if (request.method === 'GET') {
    return connection.getSync(request.path, query);
  }
  if (request.method === 'DELETE') {
    return connection.deleteSync(request.path, query);
  }
  connection.addHeader('Content-Type', request.form ? 'application/x-www-form-urlencoded' : 'application/json');
  const payload = request.form ? encodeForm(request.form) : JSON.stringify(request.payload || {});
  return request.method === 'PUT'
    ? connection.putSync(request.path, query, payload)
    : connection.postSync(request.path, query, payload);
}

export function responseBody(response: ProviderResponse): JsonRecord {
  return response && response.response ? record(parseJson(response.response)) : {};
}

function clientCredentials(settings: Settings, provider: Provider): {id: string; secret: string} {
  const id = settings ? settings[provider.settings.clientId] : null;
  const secret = settings ? settings[provider.settings.clientSecret] : null;
  if (!id || !secret) {
    return i18n.fail('providerNotConfigured', {provider: provider.name});
  }
  return {id: String(id).trim(), secret: secret};
}

function clientCall(settings: Settings, provider: Provider, request: ApiRequest): Response {
  const client = clientCredentials(settings, provider);
  return execute(request, (connection) => connection.basicAuth(client.id, client.secret));
}

function markReconnect(user: User, needed: boolean): void {
  const account = parseJson<StoredAccount>(user.extensionProperties.calendarSyncAccount);
  if (account && (account.needsReconnect === true) !== needed) {
    account.needsReconnect = needed;
    user.extensionProperties.calendarSyncAccount = JSON.stringify(account);
  }
}

function renewToken(settings: Settings, user: User, provider: Provider, credentials: Credentials): string {
  const response = clientCall(settings, provider, provider.oauth.refreshRequest(credentials));
  if (!response || !response.isSuccess) {
    if (response && REFRESH_REJECTED.indexOf(response.code) !== -1) {
      console.warn(LOG_PREFIX + 'token renewal for ' + user.login + ' was rejected with ' + response.code);
      markReconnect(user, true);
      i18n.fail('authorizationExpired', {provider: provider.name});
    }
    provider.fail(response);
  }
  const renewed = provider.oauth.parseToken(responseBody(response), credentials);
  user.extensionProperties.calendarSyncCredentials = JSON.stringify(renewed);
  return renewed.accessToken;
}

function accessToken(settings: Settings, user: User, provider: Provider, force: boolean, margin?: number): string {
  const credentials = readCredentials(user);
  if (!credentials || !credentials.refreshToken) {
    return i18n.fail('notConnected');
  }
  const account = parseJson<StoredAccount>(user.extensionProperties.calendarSyncAccount);
  if (account && account.needsReconnect === true) {
    i18n.fail('authorizationExpired', {provider: provider.name});
  }
  if (!force && credentials.accessToken && credentials.expiresAt - (margin || REFRESH_MARGIN) > Date.now()) {
    return credentials.accessToken;
  }
  return renewToken(settings, user, provider, credentials);
}

export function call(settings: Settings, user: User, provider: Provider, request: ApiRequest, tolerated?: number[]): ApiResult {
  let response = execute(request, (connection) => connection.bearerAuth(accessToken(settings, user, provider, false)));
  if (response && response.code === STATUS_UNAUTHORIZED) {
    response = execute(request, (connection) => connection.bearerAuth(accessToken(settings, user, provider, true)));
  }
  if (response && response.code === STATUS_UNAUTHORIZED) {
    markReconnect(user, true);
  }
  if (!response || (!response.isSuccess && (tolerated || []).indexOf(response.code) === -1)) {
    return provider.fail(response);
  }
  return {code: response.code, body: responseBody(response)};
}

export function prepareLongRun(settings: Settings, user: User, provider: Provider): void {
  accessToken(settings, user, provider, false, LONG_RUN_MARGIN);
}

export function listCalendars(settings: Settings, user: User, provider: Provider): CalendarInfo[] {
  let calendars: CalendarInfo[] = [];
  let pageToken: string | null = null;
  for (let page = 0; page < MAX_CALENDAR_PAGES; page++) {
    const parsed = provider.parseCalendars(call(settings, user, provider, provider.calendarsRequest(pageToken)).body);
    calendars = calendars.concat(parsed.calendars);
    pageToken = parsed.nextPage;
    if (!pageToken) {
      break;
    }
  }
  return calendars.sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
}

function cleanRedirectUri(value: unknown): string {
  const uri = typeof value === 'string' ? value.trim() : '';
  if (!OAUTH_CALLBACK_PATTERN.test(uri)) {
    i18n.fail('oauthRedirectInvalid');
  }
  return uri;
}

export function oauthAuthorization(settings: Settings, provider: Provider, redirectUri: unknown): OAuthAuthorization {
  const client = clientCredentials(settings, provider);
  return {
    authorizeUrl: provider.oauth.authorizeUrl,
    clientId: client.id,
    redirectUri: cleanRedirectUri(redirectUri),
    scope: provider.oauth.scope,
    params: provider.oauth.authorizeParams
  };
}

export function connect(settings: Settings, user: User, provider: Provider, grant: unknown): CalendarInfo[] {
  const input = record(grant);
  if (typeof input.code !== 'string' || !input.code.trim()) {
    return i18n.fail('oauthCodeMissing');
  }
  const response = clientCall(settings, provider, provider.oauth.codeRequest({
    code: input.code.trim(),
    verifier: typeof input.verifier === 'string' ? input.verifier : null,
    redirectUri: cleanRedirectUri(input.redirectUri)
  }));
  if (!response || !response.isSuccess) {
    provider.fail(response);
  }
  const previous = readAccount(user);
  const previousCredentials = user.extensionProperties.calendarSyncCredentials || null;
  const previousAccount = user.extensionProperties.calendarSyncAccount || null;
  user.extensionProperties.calendarSyncCredentials = JSON.stringify(provider.oauth.parseToken(responseBody(response), null));
  markReconnect(user, false);
  let calendars: CalendarInfo[];
  try {
    calendars = listCalendars(settings, user, provider);
  } catch (e) {
    user.extensionProperties.calendarSyncCredentials = previousCredentials;
    user.extensionProperties.calendarSyncAccount = previousAccount;
    throw e;
  }
  const name = provider.accountName(calendars);
  user.extensionProperties.calendarSyncAccount = JSON.stringify({provider: provider.id, name: name, connectedAt: Date.now()});
  const sameAccount = !!previous && previous.provider.id === provider.id && previous.account.name === name;
  if (!sameAccount) {
    user.extensionProperties.calendarSyncPreferences = null;
  }
  return calendars;
}

export function disconnect(_settings: Settings, user: User): string | null {
  const connection = readAccount(user);
  const credentials = readCredentials(user);
  let unconfirmed: string | null = null;
  if (connection && credentials && credentials.refreshToken && connection.provider.oauth.revokeRequest) {
    let code: number | null = null;
    try {
      const response = execute(connection.provider.oauth.revokeRequest(credentials), () => undefined);
      code = response ? response.code : null;
    } catch (e) {
      console.warn(LOG_PREFIX + 'revoking the authorization failed: ' + i18n.errorDetails(e).message);
    }
    if (code !== STATUS_OK && code !== STATUS_BAD_REQUEST) {
      console.warn(LOG_PREFIX + 'the provider did not confirm the revocation, status ' + (code || 'none'));
      unconfirmed = connection.provider.name;
    }
  }
  user.extensionProperties.calendarSyncAccount = null;
  user.extensionProperties.calendarSyncCredentials = null;
  user.extensionProperties.calendarSyncPreferences = null;
  return unconfirmed;
}

export function savePreferences(settings: Settings, user: User, body: JsonRecord): void {
  const connection = readAccount(user);
  if (!connection) {
    i18n.fail('notConnected');
  }
  const calendarId = typeof body.calendarId === 'string' && body.calendarId ? body.calendarId : null;
  const enabled = body.enabled === true;
  if (enabled && !calendarId) {
    i18n.fail('calendarRequired');
  }
  const stored = readPreferences(user);
  let calendarName: string | null = null;
  if (calendarId && calendarId === stored.calendarId && stored.calendarName) {
    calendarName = stored.calendarName;
  } else if (calendarId) {
    const calendar = listCalendars(settings, user, connection.provider).find((item) => item.id === calendarId);
    if (!calendar) {
      i18n.fail('calendarNotFound');
    }
    calendarName = calendar.name;
  }
  const preferences: Preferences = {
    enabled: enabled,
    calendarId: calendarId,
    calendarName: calendarName,
    timeBlocks: body.timeBlocks !== false,
    resolved: resolvedMode(body.resolved)
  };
  user.extensionProperties.calendarSyncPreferences = JSON.stringify(preferences);
}

export function createCalendar(settings: Settings, user: User, name: unknown): CalendarInfo {
  const connection = readAccount(user);
  if (!connection) {
    return i18n.fail('notConnected');
  }
  const cleaned = typeof name === 'string' ? name.trim().slice(0, MAX_NAME_LENGTH) : '';
  if (!cleaned) {
    i18n.fail('calendarNameRequired');
  }
  const provider = connection.provider;
  return provider.parseCalendar(call(settings, user, provider, provider.createCalendarRequest(cleaned)).body);
}

export function fieldType(typeName: unknown): FieldType | null {
  const type = String(typeName || '').toLowerCase();
  if (type === 'period') {
    return 'period';
  }
  if (type === 'date') {
    return 'date';
  }
  if (type.indexOf('date') !== -1 && type.indexOf('time') !== -1) {
    return 'dateTime';
  }
  return type.indexOf('user') === 0 ? 'user' : null;
}

function projectFields(project: Project): ProjectField[] {
  const fields: ProjectField[] = [];
  try {
    project.fields.forEach((field) => {
      const type = fieldType(field.typeName);
      if (type && field.name !== SPENT_TIME_FIELD) {
        fields.push({name: field.name, type: type});
      }
    });
  } catch (e) {
    console.warn(LOG_PREFIX + 'cannot read the fields of ' + project.key + ': ' + i18n.errorDetails(e).message);
  }
  return fields;
}

function firstField(fields: ProjectField[], types: FieldType[], pattern?: RegExp): string | null {
  const match = fields.find((field) => types.indexOf(field.type) !== -1 && (!pattern || pattern.test(field.name)));
  return match ? match.name : null;
}

export function detectMapping(fields: ProjectField[]): FieldMapping {
  const start = firstField(fields, ['dateTime'], /start|begin|planned|scheduled|termin/i) ||
    firstField(fields, ['date'], /start|begin|planned|scheduled|termin/i) ||
    firstField(fields, ['dateTime']) ||
    firstField(fields, ['date'], /due|deadline|fällig/i) ||
    firstField(fields, ['date']);
  const startField = fields.find((field) => field.name === start);
  const end = startField && startField.type === 'date'
    ? fields
      .filter((field) => field.type === 'date' && field.name !== start && /due|deadline|end|fällig/i.test(field.name))
      .map((field) => field.name)[0] || null
    : null;
  const periods = fields.filter((field) => field.type === 'period');
  const estimation = firstField(periods, ['period'], /^estimat|schätz/i) || (periods.length === 1 ? periods[0].name : null);
  const assignee = firstField(fields, ['user'], /^assignee$/i) || firstField(fields, ['user']);
  return {start: start, end: end, estimation: estimation, assignee: assignee};
}

function isValidField(fields: ProjectField[], key: MappingKey, name: string): boolean {
  return fields.some((field) => field.name === name && MAPPING_TYPES[key].indexOf(field.type) !== -1);
}

function storedMapping(project: Project): StoredMapping | null {
  const stored = parseJson<StoredMapping>(project.extensionProperties.calendarSyncMapping);
  return stored && stored.saved === true ? stored : null;
}

export function readMapping(project: Project): ProjectMapping {
  const fields = projectFields(project);
  const stored = storedMapping(project);
  const detected = detectMapping(fields);
  const mapping: FieldMapping = {start: null, end: null, estimation: null, assignee: null};
  MAPPING_KEYS.forEach((key) => {
    const name = stored ? stored[key] || null : detected[key];
    mapping[key] = name && isValidField(fields, key, name) ? name : null;
  });
  const types: Record<string, FieldType> = {};
  fields.forEach((field) => {
    types[field.name] = field.type;
  });
  return {
    fields: fields,
    mapping: mapping,
    detected: detected,
    saved: !!stored,
    types: types,
    confidential: !!stored && stored.confidential === true
  };
}

export function mappedFields(project: Project): string[] {
  const mapping: Partial<FieldMapping> = storedMapping(project) || readMapping(project).mapping;
  return MAPPING_KEYS.map((key) => mapping[key]).filter((name): name is string => typeof name === 'string' && !!name);
}

export function saveMapping(project: Project, body: JsonRecord): void {
  const fields = projectFields(project);
  const mapping: StoredMapping = {saved: true, confidential: !!body && body.confidential === true};
  MAPPING_KEYS.forEach((key) => {
    const value = body ? body[key] : null;
    const name = typeof value === 'string' && value.trim() ? value.trim() : null;
    if (name && !isValidField(fields, key, name)) {
      i18n.fail('fieldInvalid', {field: name});
    }
    mapping[key] = name;
  });
  project.extensionProperties.calendarSyncMapping = JSON.stringify(mapping);
  markProject(project);
}

export function markProject(project: Project): void {
  if (project.extensionProperties.calendarSyncActive !== true) {
    project.extensionProperties.calendarSyncActive = true;
  }
}
