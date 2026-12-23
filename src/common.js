const http = require('@jetbrains/youtrack-scripting-api/http');
const providers = require('./providers');
const i18n = require('./i18n');

const LOG_PREFIX = 'calendar-sync: ';
const OAUTH_CALLBACK_PATTERN = /^https?:\/\/[^\s?#]+\/api\/appResources\/[^\s?#/]+\/widgets\/oauth-callback\/index\.html$/;
const REFRESH_MARGIN = 60 * 1000;
const STATUS_OK = 200;
const STATUS_BAD_REQUEST = 400;
const LONG_RUN_MARGIN = 20 * 60 * 1000;
const REFRESH_REJECTED = [400, 401];
const STATUS_UNAUTHORIZED = 401;
const MAX_CALENDAR_PAGES = 4;
const MAX_NAME_LENGTH = 120;
const RESOLVED_MODES = ['keep', 'mark', 'remove'];
const DEFAULT_PREFERENCES = {enabled: false, calendarId: null, calendarName: null, timeBlocks: true, resolved: 'mark'};
const SPENT_TIME_FIELD = 'Spent time';
const MAPPING_KEYS = ['start', 'end', 'estimation', 'assignee'];
const MAPPING_TYPES = {
  start: ['date', 'dateTime'],
  end: ['date', 'dateTime'],
  estimation: ['period'],
  assignee: ['user']
};

function parseJson(value, fallback) {
  if (!value) {
    return fallback;
  }
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function respond(ctx, produce) {
  let lang = 'en';
  try {
    lang = i18n.language(ctx);
    ctx.response.json(produce(lang));
  } catch (e) {
    console.error(LOG_PREFIX + i18n.errorMessage('en', e) + (e && e.stack ? '\n' + e.stack : ''));
    ctx.response.json({error: i18n.errorMessage(lang, e && (e.i18nKey || e.isPublic) ? e : null)});
  }
}

function requestBody(ctx) {
  try {
    return ctx.request.json() || {};
  } catch {
    return i18n.fail('invalidBody');
  }
}

function isGuest(user) {
  return !user || user.login === 'guest';
}

function requireUser(user) {
  if (isGuest(user)) {
    i18n.fail('guestNotAllowed');
  }
  return user;
}

function findProvider(id) {
  const provider = providers.find(id);
  if (!provider) {
    i18n.fail('unknownProvider', {provider: id});
  }
  return provider;
}

function readAccount(user) {
  if (isGuest(user)) {
    return null;
  }
  const account = parseJson(user.extensionProperties.calendarSyncAccount, null);
  const provider = account ? providers.find(account.provider) : null;
  return provider ? {account: account, provider: provider} : null;
}

function readCredentials(user) {
  return parseJson(user.extensionProperties.calendarSyncCredentials, null);
}

function readPreferences(user) {
  const stored = parseJson(user.extensionProperties.calendarSyncPreferences, null) || {};
  return {
    enabled: stored.enabled === true && !!stored.calendarId,
    calendarId: stored.calendarId || null,
    calendarName: stored.calendarName || null,
    timeBlocks: stored.timeBlocks !== false,
    resolved: RESOLVED_MODES.indexOf(stored.resolved) !== -1 ? stored.resolved : DEFAULT_PREFERENCES.resolved
  };
}

function accountStatus(user, lang, settings) {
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

function encodeForm(form) {
  return Object.keys(form)
    .filter((key) => form[key] !== null && form[key] !== undefined)
    .map((key) => encodeURIComponent(key) + '=' + encodeURIComponent(form[key]))
    .join('&');
}

function execute(request, authorize) {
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

function responseBody(response) {
  return response && response.response ? parseJson(response.response, {}) : {};
}

function clientCall(settings, provider, request) {
  if (!providers.isConfigured(provider, settings)) {
    i18n.fail('providerNotConfigured', {provider: provider.name});
  }
  const clientId = String(settings[provider.settings.clientId]).trim();
  return execute(request, (connection) => connection.basicAuth(clientId, settings[provider.settings.clientSecret]));
}

function markReconnect(user, needed) {
  const account = parseJson(user.extensionProperties.calendarSyncAccount, null);
  if (account && (account.needsReconnect === true) !== needed) {
    account.needsReconnect = needed;
    user.extensionProperties.calendarSyncAccount = JSON.stringify(account);
  }
}

function renewToken(settings, user, provider, credentials) {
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

function accessToken(settings, user, provider, force, margin) {
  const credentials = readCredentials(user);
  if (!credentials || !credentials.refreshToken) {
    i18n.fail('notConnected');
  }
  const account = parseJson(user.extensionProperties.calendarSyncAccount, null);
  if (account && account.needsReconnect === true) {
    i18n.fail('authorizationExpired', {provider: provider.name});
  }
  if (!force && credentials.accessToken && credentials.expiresAt - (margin || REFRESH_MARGIN) > Date.now()) {
    return credentials.accessToken;
  }
  return renewToken(settings, user, provider, credentials);
}

function call(settings, user, provider, request, tolerated) {
  let response = execute(request, (connection) => connection.bearerAuth(accessToken(settings, user, provider, false)));
  if (response && response.code === STATUS_UNAUTHORIZED) {
    response = execute(request, (connection) => connection.bearerAuth(accessToken(settings, user, provider, true)));
  }
  if (response && response.code === STATUS_UNAUTHORIZED) {
    markReconnect(user, true);
  }
  if (!response || (!response.isSuccess && (tolerated || []).indexOf(response.code) === -1)) {
    provider.fail(response);
  }
  return {code: response.code, body: responseBody(response)};
}

function prepareLongRun(settings, user, provider) {
  accessToken(settings, user, provider, false, LONG_RUN_MARGIN);
}

function listCalendars(settings, user, provider) {
  let calendars = [];
  let pageToken = null;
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

function cleanRedirectUri(value) {
  const uri = typeof value === 'string' ? value.trim() : '';
  if (!OAUTH_CALLBACK_PATTERN.test(uri)) {
    i18n.fail('oauthRedirectInvalid');
  }
  return uri;
}

function oauthAuthorization(settings, provider, redirectUri) {
  if (!providers.isConfigured(provider, settings)) {
    i18n.fail('providerNotConfigured', {provider: provider.name});
  }
  return {
    authorizeUrl: provider.oauth.authorizeUrl,
    clientId: String(settings[provider.settings.clientId]).trim(),
    redirectUri: cleanRedirectUri(redirectUri),
    scope: provider.oauth.scope,
    params: provider.oauth.authorizeParams
  };
}

function connect(settings, user, provider, grant) {
  if (!grant || typeof grant.code !== 'string' || !grant.code.trim()) {
    i18n.fail('oauthCodeMissing');
  }
  const response = clientCall(settings, provider, provider.oauth.codeRequest({
    code: grant.code.trim(),
    verifier: typeof grant.verifier === 'string' ? grant.verifier : null,
    redirectUri: cleanRedirectUri(grant.redirectUri)
  }));
  if (!response || !response.isSuccess) {
    provider.fail(response);
  }
  const previous = readAccount(user);
  const previousCredentials = user.extensionProperties.calendarSyncCredentials || null;
  const previousAccount = user.extensionProperties.calendarSyncAccount || null;
  user.extensionProperties.calendarSyncCredentials = JSON.stringify(provider.oauth.parseToken(responseBody(response), null));
  markReconnect(user, false);
  let calendars;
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

function disconnect(settings, user) {
  const connection = readAccount(user);
  const credentials = readCredentials(user);
  let unconfirmed = null;
  if (connection && credentials && credentials.refreshToken && connection.provider.oauth.revokeRequest) {
    let code = null;
    try {
      const response = execute(connection.provider.oauth.revokeRequest(credentials), () => undefined);
      code = response ? response.code : null;
    } catch (e) {
      console.warn(LOG_PREFIX + 'revoking the authorization failed: ' + (e && e.message));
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

function savePreferences(settings, user, body) {
  const connection = readAccount(user);
  if (!connection) {
    i18n.fail('notConnected');
  }
  const calendarId = typeof body.calendarId === 'string' && body.calendarId ? body.calendarId : null;
  const enabled = body.enabled === true;
  if (enabled && !calendarId) {
    i18n.fail('calendarRequired');
  }
  let calendarName = null;
  if (calendarId) {
    const calendar = listCalendars(settings, user, connection.provider).find((item) => item.id === calendarId);
    if (!calendar) {
      i18n.fail('calendarNotFound');
    }
    calendarName = calendar.name;
  }
  user.extensionProperties.calendarSyncPreferences = JSON.stringify({
    enabled: enabled,
    calendarId: calendarId,
    calendarName: calendarName,
    timeBlocks: body.timeBlocks !== false,
    resolved: RESOLVED_MODES.indexOf(body.resolved) !== -1 ? body.resolved : DEFAULT_PREFERENCES.resolved
  });
}

function createCalendar(settings, user, name) {
  const connection = readAccount(user);
  if (!connection) {
    i18n.fail('notConnected');
  }
  const cleaned = typeof name === 'string' ? name.trim().slice(0, MAX_NAME_LENGTH) : '';
  if (!cleaned) {
    i18n.fail('calendarNameRequired');
  }
  const provider = connection.provider;
  return provider.parseCalendar(call(settings, user, provider, provider.createCalendarRequest(cleaned)).body);
}

function fieldType(typeName) {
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

function projectFields(project) {
  const fields = [];
  try {
    project.fields.forEach((field) => {
      const type = fieldType(field.typeName);
      if (type && field.name !== SPENT_TIME_FIELD) {
        fields.push({name: field.name, type: type});
      }
    });
  } catch (e) {
    console.warn(LOG_PREFIX + 'cannot read the fields of ' + project.key + ': ' + (e && e.message));
  }
  return fields;
}

function firstField(fields, types, pattern) {
  const match = fields.find((field) => types.indexOf(field.type) !== -1 && (!pattern || pattern.test(field.name)));
  return match ? match.name : null;
}

function detectMapping(fields) {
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

function isValidField(fields, key, name) {
  return fields.some((field) => field.name === name && MAPPING_TYPES[key].indexOf(field.type) !== -1);
}

function readMapping(project) {
  const fields = projectFields(project);
  const stored = parseJson(project.extensionProperties.calendarSyncMapping, null);
  const detected = detectMapping(fields);
  const saved = !!stored && stored.saved === true;
  const mapping = {};
  MAPPING_KEYS.forEach((key) => {
    const name = saved ? stored[key] || null : detected[key];
    mapping[key] = name && isValidField(fields, key, name) ? name : null;
  });
  const types = {};
  fields.forEach((field) => {
    types[field.name] = field.type;
  });
  return {
    fields: fields,
    mapping: mapping,
    detected: detected,
    saved: saved,
    types: types,
    confidential: saved && stored.confidential === true
  };
}

function mappedFields(project) {
  const stored = parseJson(project.extensionProperties.calendarSyncMapping, null);
  const mapping = stored && stored.saved === true ? stored : readMapping(project).mapping;
  return MAPPING_KEYS.map((key) => mapping[key]).filter((name) => typeof name === 'string' && !!name);
}

function saveMapping(project, body) {
  const fields = projectFields(project);
  const mapping = {saved: true, confidential: !!body && body.confidential === true};
  MAPPING_KEYS.forEach((key) => {
    const name = body && typeof body[key] === 'string' && body[key].trim() ? body[key].trim() : null;
    if (name && !isValidField(fields, key, name)) {
      i18n.fail('fieldInvalid', {field: name});
    }
    mapping[key] = name;
  });
  project.extensionProperties.calendarSyncMapping = JSON.stringify(mapping);
  markProject(project);
}

function markProject(project) {
  if (project.extensionProperties.calendarSyncActive !== true) {
    project.extensionProperties.calendarSyncActive = true;
  }
}

exports.LOG_PREFIX = LOG_PREFIX;
exports.parseJson = parseJson;
exports.respond = respond;
exports.requestBody = requestBody;
exports.requireUser = requireUser;
exports.findProvider = findProvider;
exports.readAccount = readAccount;
exports.readPreferences = readPreferences;
exports.accountStatus = accountStatus;
exports.execute = execute;
exports.responseBody = responseBody;
exports.call = call;
exports.prepareLongRun = prepareLongRun;
exports.listCalendars = listCalendars;
exports.oauthAuthorization = oauthAuthorization;
exports.connect = connect;
exports.disconnect = disconnect;
exports.savePreferences = savePreferences;
exports.createCalendar = createCalendar;
exports.fieldType = fieldType;
exports.detectMapping = detectMapping;
exports.readMapping = readMapping;
exports.mappedFields = mappedFields;
exports.saveMapping = saveMapping;
exports.markProject = markProject;
