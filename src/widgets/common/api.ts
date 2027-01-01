import type {HostAPI} from '../../../@types/globals';
import {lang, t} from './i18n';
import type {
  AccountStatus, CalendarInfo, FieldMapping, OAuthAuthorization, OAuthGrant, Preferences, ProjectConfig, ProjectPlan, ResyncPlan,
  SyncResult
} from './types';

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
const PROJECT_BATCH = 10;

const NO_PLAN: ProjectPlan = {issues: [], current: 0};

async function projectPlan(host: HostAPI, projectId: string): Promise<ProjectPlan> {
  try {
    const path = `admin/projects/${projectId}/extensionEndpoints/${APP_NAME}/project/plan`;
    const response = await host.fetchYouTrack<Result<Partial<ProjectPlan>>>(path, {query: {lang}});
    return response && Array.isArray(response.issues)
      ? {issues: response.issues, current: Number(response.current) || 0}
      : NO_PLAN;
  } catch {
    return NO_PLAN;
  }
}

type ProjectEntry = {id: string; shortName?: string; archived?: boolean};

async function attachedProjectPlans(host: HostAPI, known: string[], limit: number): Promise<ProjectPlan> {
  const plan: ProjectPlan = {issues: [], current: 0};
  let projects: ProjectEntry[];
  try {
    projects = await host.fetchYouTrack<ProjectEntry[]>('admin/projects', {
      query: {fields: 'id,shortName,archived', $top: String(MAX_PROJECTS)}
    });
  } catch {
    return plan;
  }
  const active = (Array.isArray(projects) ? projects : [])
    .filter(project => project.id && !project.archived && known.indexOf(project.shortName ?? '') === -1);
  for (let index = 0; index < active.length && plan.issues.length < limit; index += PROJECT_BATCH) {
    const batch = await Promise.all(active.slice(index, index + PROJECT_BATCH).map(project => projectPlan(host, project.id)));
    batch.forEach(found => {
      plan.issues = plan.issues.concat(found.issues);
      plan.current += found.current;
    });
  }
  return plan;
}

function projectLeaders(issues: string[], marked: string[]): string[] {
  const seen = new Set(marked);
  return issues.filter(id => {
    const key = id.slice(0, id.lastIndexOf('-'));
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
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
      const known = await post<ResyncPlan>(host, 'account/resync/plan');
      const discovered = known.issues.length < MAX_ISSUES
        ? await attachedProjectPlans(host, known.projects ?? [], MAX_ISSUES - known.issues.length)
        : NO_PLAN;
      const issues = Array.from(new Set(known.issues.concat(discovered.issues))).slice(0, MAX_ISSUES);
      return {
        issues,
        leaders: projectLeaders(issues, known.projects ?? []),
        current: (Number(known.current) || 0) + discovered.current
      };
    },
    runResync: (issues: string[]) => post<SyncResult>(host, 'account/resync/run', {issues}),

    getProjectConfig: () => request<ProjectConfig>(host, 'project/config', {scope: true}),
    saveProjectConfig: (mapping: FieldMapping, confidential: boolean) =>
      post<ProjectConfig>(host, 'project/config', {...mapping, confidential}, true)
  };
}

export type Api = ReturnType<typeof createApi>;
