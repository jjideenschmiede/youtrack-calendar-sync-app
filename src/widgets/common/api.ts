import type {HostAPI} from '../../../@types/globals';
import {lang, t} from './i18n';
import type {AccountStatus, CalendarInfo, FieldMapping, OAuthAuthorization, OAuthGrant, Preferences, ProjectConfig, SyncResult} from './types';

type Result<T> = T & {error?: string};
type Params = {method?: string; query?: Record<string, string>; body?: unknown; scope?: boolean};

export class ApiError extends Error {}

async function request<T>(host: HostAPI, path: string, params: Params = {}): Promise<T> {
  let response: Result<T>;
  try {
    response = await host.fetchApp<Result<T>>(path, {scope: false, ...params, query: {...params.query, lang}});
  } catch (e) {
    throw new ApiError(e instanceof Error && e.message ? e.message : t('requestFailed'));
  }
  if (response && response.error) {
    throw new ApiError(response.error);
  }
  return response;
}

function post<T>(host: HostAPI, path: string, body: unknown = {}, scope = false): Promise<T> {
  return request<T>(host, path, {method: 'POST', body, scope});
}

export function createApi(host: HostAPI) {
  return {
    getAccount: () => request<AccountStatus>(host, 'account/status'),
    startOAuth: (provider: string, redirectUri: string) =>
      post<OAuthAuthorization>(host, 'account/oauth/start', {provider, redirectUri}),
    connectOAuth: (provider: string, oauth: OAuthGrant) =>
      post<AccountStatus>(host, 'account/connect', {provider, oauth}),
    disconnect: () => post<AccountStatus>(host, 'account/disconnect'),
    getCalendars: () => post<{calendars: CalendarInfo[]}>(host, 'account/calendars'),
    createCalendar: (name: string) => post<{calendar: CalendarInfo}>(host, 'account/calendars/create', {name}),
    savePreferences: (preferences: Preferences) => post<AccountStatus>(host, 'account/preferences', preferences),
    planResync: () => post<{issues: string[]}>(host, 'account/resync/plan'),
    runResync: (issues: string[]) => post<SyncResult>(host, 'account/resync/run', {issues}),

    getProjectConfig: () => request<ProjectConfig>(host, 'project/config', {scope: true}),
    saveProjectConfig: (mapping: FieldMapping) => post<ProjectConfig>(host, 'project/config', mapping, true)
  };
}

export type Api = ReturnType<typeof createApi>;
