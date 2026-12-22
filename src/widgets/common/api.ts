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

const APP_NAME = 'calendar-sync';
const MAX_ISSUES = 500;
const MAX_PROJECTS = 1000;
const PROJECT_BATCH = 5;

async function projectIssues(host: HostAPI, projectId: string): Promise<string[]> {
  try {
    const path = `admin/projects/${projectId}/extensionEndpoints/${APP_NAME}/project/plan`;
    const response = await host.fetchYouTrack<Result<{issues?: string[]}>>(path, {query: {lang}});
    return response && Array.isArray(response.issues) ? response.issues : [];
  } catch {
    return [];
  }
}

async function attachedProjectIssues(host: HostAPI): Promise<string[]> {
  let projects: {id: string; archived?: boolean}[];
  try {
    projects = await host.fetchYouTrack<{id: string; archived?: boolean}[]>('admin/projects', {
      query: {fields: 'id,archived', $top: String(MAX_PROJECTS)}
    });
  } catch {
    return [];
  }
  const active = (Array.isArray(projects) ? projects : []).filter(project => project.id && !project.archived);
  let issues: string[] = [];
  for (let index = 0; index < active.length; index += PROJECT_BATCH) {
    const batch = await Promise.all(active.slice(index, index + PROJECT_BATCH).map(project => projectIssues(host, project.id)));
    issues = issues.concat(...batch);
  }
  return issues;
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
    planResync: async () => {
      const [known, discovered] = await Promise.all([
        post<{issues: string[]}>(host, 'account/resync/plan'),
        attachedProjectIssues(host)
      ]);
      return {issues: Array.from(new Set(known.issues.concat(discovered))).slice(0, MAX_ISSUES)};
    },
    runResync: (issues: string[]) => post<SyncResult>(host, 'account/resync/run', {issues}),

    getProjectConfig: () => request<ProjectConfig>(host, 'project/config', {scope: true}),
    saveProjectConfig: (mapping: FieldMapping) => post<ProjectConfig>(host, 'project/config', mapping, true)
  };
}

export type Api = ReturnType<typeof createApi>;
