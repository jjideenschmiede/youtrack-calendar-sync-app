import type {User} from '@jetbrains/youtrack-scripting-api/entities';

const DEFAULT_LANGUAGE = 'en';

const ENGLISH = {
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
};

export type Language = 'de' | 'en';
export type MessageKey = keyof typeof ENGLISH;
export type Localized = Record<Language, string>;
export type MessageParams = Record<string, string | number | Localized>;

export interface AppError extends Error {
  i18nKey?: MessageKey;
  i18nParams?: MessageParams;
  isPublic?: boolean;
}

interface LanguageContext {
  request: {getParameter(name: string): string | undefined};
  currentUser: User;
}

const GERMAN: Record<MessageKey, string> = {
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
};

const MESSAGES: Record<Language, Record<MessageKey, string>> = {de: GERMAN, en: ENGLISH};

function normalize(value: unknown): Language | null {
  const text = typeof value === 'string' ? value.toLowerCase() : '';
  if (text.indexOf('de') === 0) {
    return 'de';
  }
  return text.indexOf('en') === 0 ? 'en' : null;
}

export function language(ctx: LanguageContext): Language {
  const requested = normalize(ctx.request.getParameter('lang'));
  if (requested) {
    return requested;
  }
  return normalize(ctx.currentUser.language) || DEFAULT_LANGUAGE;
}

export function pick(lang: Language, value: string | Localized): string {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return value[lang] || value[DEFAULT_LANGUAGE] || '';
}

export function translate(lang: Language, key: MessageKey, params?: MessageParams): string {
  const dictionary = MESSAGES[lang] || MESSAGES[DEFAULT_LANGUAGE];
  const template = dictionary[key] || MESSAGES[DEFAULT_LANGUAGE][key] || key;
  return template.replace(/\{(\w+)\}/g, (match: string, name: string) => {
    const value = params ? params[name] : undefined;
    if (value === undefined || value === null) {
      return match;
    }
    return typeof value === 'object' ? pick(lang, value) : String(value);
  });
}

export function fail(key: MessageKey, params?: MessageParams): never {
  const error: AppError = new Error(key);
  error.i18nKey = key;
  error.i18nParams = params || {};
  throw error;
}

export function failRaw(message: string): never {
  const error: AppError = new Error(message);
  error.isPublic = true;
  throw error;
}

export function errorDetails(error: unknown): Partial<AppError> {
  return typeof error === 'object' && error !== null ? error : {};
}

export function errorMessage(lang: Language, error: unknown): string {
  const details = errorDetails(error);
  if (details.i18nKey) {
    return translate(lang, details.i18nKey, details.i18nParams);
  }
  if (details.message) {
    return details.message;
  }
  const text = error === null || error === undefined ? '' : String(error);
  return text && text !== '[object Object]' ? text : translate(lang, 'unknownError');
}
