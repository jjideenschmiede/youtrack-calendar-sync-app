const DEFAULT_LANGUAGE = 'en';
const SUPPORTED = ['de', 'en'];

const MESSAGES = {
  de: {
    unknownError: 'Unbekannter Fehler.',
    invalidBody: 'Ungültiger Request-Body.',
    guestNotAllowed: 'Gäste können keinen Kalender verbinden. Bitte melde dich an.',
    notConnected: 'Kein Kalender verbunden. Bitte zuerst im Profil unter „Calendar Sync“ verbinden.',
    unknownProvider: 'Unbekannter Anbieter: {provider}',
    providerNotConfigured: '{provider} ist noch nicht eingerichtet. Ein Administrator muss in den Einstellungen der App die OAuth-Zugangsdaten hinterlegen.',
    oauthRedirectInvalid: 'Die Weiterleitungsadresse für die Anmeldung ist ungültig.',
    oauthCodeMissing: 'Die Anmeldung hat keinen Code geliefert. Bitte versuche es erneut.',
    authorizationExpired: 'Die Verbindung zu {provider} ist abgelaufen oder wurde widerrufen. Bitte verbinde den Kalender im Profil erneut.',
    providerNoToken: '{provider} hat kein Zugriffstoken geliefert.',
    providerNoRefreshToken: '{provider} hat keine dauerhafte Freigabe erteilt. Bitte entferne den Zugriff der App in deinem Konto bei {provider} und verbinde dich erneut.',
    providerRateLimit: '{provider} hat zu viele Anfragen erhalten. Bitte versuche es in ein paar Minuten erneut.',
    providerForbidden: '{provider} hat den Zugriff abgelehnt. Bitte prüfe, ob du auf den Kalender schreiben darfst.',
    providerStatus: '{provider} hat mit Status {status} geantwortet.',
    providerUnreachable: '{provider} ist nicht erreichbar.',
    calendarRequired: 'Bitte wähle einen Kalender aus.',
    calendarNotFound: 'Der ausgewählte Kalender wurde nicht gefunden oder ist nicht beschreibbar.',
    calendarNameRequired: 'Bitte gib einen Namen für den Kalender an.',
    fieldInvalid: 'Das Feld „{field}“ gibt es in diesem Projekt nicht oder es hat den falschen Typ.',
    tooManyIssues: 'Es können höchstens {max} Tickets pro Anfrage synchronisiert werden.'
  },
  en: {
    unknownError: 'Unknown error.',
    invalidBody: 'Invalid request body.',
    guestNotAllowed: 'Guests cannot connect a calendar. Please log in.',
    notConnected: 'No calendar connected. Please connect it in your profile under "Calendar Sync" first.',
    unknownProvider: 'Unknown provider: {provider}',
    providerNotConfigured: '{provider} is not set up yet. An administrator has to enter the OAuth credentials in the settings of the app.',
    oauthRedirectInvalid: 'The redirect address for the sign-in is invalid.',
    oauthCodeMissing: 'The sign-in did not return a code. Please try again.',
    authorizationExpired: 'The connection to {provider} has expired or was revoked. Please reconnect the calendar in your profile.',
    providerNoToken: '{provider} did not return an access token.',
    providerNoRefreshToken: '{provider} did not grant permanent access. Please remove the access of the app in your {provider} account and connect again.',
    providerRateLimit: '{provider} received too many requests. Please try again in a few minutes.',
    providerForbidden: '{provider} denied the access. Please check that you are allowed to write to the calendar.',
    providerStatus: '{provider} responded with status {status}.',
    providerUnreachable: '{provider} cannot be reached.',
    calendarRequired: 'Please select a calendar.',
    calendarNotFound: 'The selected calendar was not found or is not writable.',
    calendarNameRequired: 'Please enter a name for the calendar.',
    fieldInvalid: 'The field "{field}" does not exist in this project or has the wrong type.',
    tooManyIssues: 'At most {max} issues can be synced per request.'
  }
};

function normalize(value) {
  const text = typeof value === 'string' ? value.toLowerCase() : '';
  if (text.indexOf('de') === 0) {
    return 'de';
  }
  return text.indexOf('en') === 0 ? 'en' : null;
}

function language(ctx) {
  const requested = normalize(ctx.request.getParameter('lang'));
  if (requested) {
    return requested;
  }
  return normalize(ctx.currentUser.language) || DEFAULT_LANGUAGE;
}

function pick(lang, value) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  return value[lang] || value[DEFAULT_LANGUAGE] || '';
}

function translate(lang, key, params) {
  const dictionary = MESSAGES[SUPPORTED.indexOf(lang) !== -1 ? lang : DEFAULT_LANGUAGE];
  const template = dictionary[key] || MESSAGES[DEFAULT_LANGUAGE][key] || key;
  return template.replace(/\{(\w+)\}/g, (match, name) => {
    if (!params || params[name] === undefined || params[name] === null) {
      return match;
    }
    return String(pick(lang, params[name]));
  });
}

function fail(key, params) {
  const error = new Error(key);
  error.i18nKey = key;
  error.i18nParams = params || {};
  throw error;
}

function failRaw(message) {
  const error = new Error(message);
  error.isPublic = true;
  throw error;
}

function errorMessage(lang, error) {
  if (error && error.i18nKey) {
    return translate(lang, error.i18nKey, error.i18nParams);
  }
  if (error && error.message) {
    return error.message;
  }
  const text = error === null || error === undefined ? '' : String(error);
  return text && text !== '[object Object]' ? text : translate(lang, 'unknownError');
}

exports.language = language;
exports.pick = pick;
exports.translate = translate;
exports.fail = fail;
exports.failRaw = failRaw;
exports.errorMessage = errorMessage;
