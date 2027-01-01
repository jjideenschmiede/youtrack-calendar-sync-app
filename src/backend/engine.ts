import * as entities from '@jetbrains/youtrack-scripting-api/entities';
import type {Issue, User} from '@jetbrains/youtrack-scripting-api/entities';
import * as dateTime from '@jetbrains/youtrack-scripting-api/date-time';
import * as common from './common';
import type {ProjectMapping} from './common';
import * as summaries from './summaries';
import * as events from './events';
import type {CalendarEvent, EventInput} from './events';
import * as i18n from './i18n';
import {parseJson} from './model';
import type {FieldMapping, FieldType, Preferences, Settings, SyncResult} from './model';
import type {Provider} from './providers';

const MINUTES_PER_DAY = 8 * 60;
const DAYS_PER_WEEK = 5;
const STATUS_NOT_FOUND = 404;
const STATUS_CONFLICT = 409;
const STATUS_GONE = 410;
const DATE_FORMAT = 'yyyy-MM-dd';
const SUMMARY_RETRY_DELAY = 10 * 60 * 1000;
const MAX_SUMMARIES_PER_DAY = 20;
const RATE_LIMIT_ERROR = 'providerRateLimit';
const VISIBILITY_PROPERTIES = ['permittedGroups', 'permittedUsers'];

interface PeriodValue {
  getMinutes?: () => unknown;
  getHours?: () => unknown;
  getDays?: () => unknown;
  getWeeks?: () => unknown;
}

interface AssigneeValue {
  login?: string;
  forEach?: (visitor: (user: User | null) => void) => void;
}

interface EventEntry {
  provider: string;
  calendarId: string;
  eventId: string;
  hash: string;
}

interface SummaryCache {
  hash?: string;
  text?: string;
  failedAt?: number;
  day?: string;
  count?: number;
}

interface EventTarget {
  calendarId: string;
  eventId: string;
  freshId: string;
  known: boolean;
}

interface SummaryState {
  hash: string;
  day: string;
  count: number;
  description: string;
  text: string | null;
  stale: string | null;
  due: boolean;
}

interface ActiveCalendar {
  user: User;
  provider: Provider;
  preferences: Preferences;
  calendarId: string;
}

interface SyncTarget {
  provider: Provider;
  calendarId: string;
  event: CalendarEvent;
  hash: string;
}

type SummaryReader = () => string | null;

export type SummaryMode = 'request' | 'defer';

function fieldValue(issue: Issue, name: string | null): unknown {
  if (!name) {
    return null;
  }
  try {
    const value: unknown = issue.fields[name];
    return value === undefined ? null : value;
  } catch {
    return null;
  }
}

function amount(value: unknown): number {
  return Number(value) || 0;
}

function periodMinutes(value: unknown): number {
  const period = value as PeriodValue | null | undefined;
  if (!period || typeof period.getMinutes !== 'function') {
    return 0;
  }
  const hours = typeof period.getHours === 'function' ? amount(period.getHours()) : 0;
  const weeks = typeof period.getWeeks === 'function' ? amount(period.getWeeks()) : 0;
  const days = (typeof period.getDays === 'function' ? amount(period.getDays()) : 0) + DAYS_PER_WEEK * weeks;
  return amount(period.getMinutes()) + 60 * hours + MINUTES_PER_DAY * days;
}

function fieldTypeOf(project: ProjectMapping, name: string | null): FieldType | undefined {
  return name ? project.types[name] : undefined;
}

function localDate(timestamp: unknown, type: FieldType | undefined, user: User): string | null {
  if (typeof timestamp !== 'number') {
    return null;
  }
  if (type !== 'dateTime') {
    return events.utcDate(timestamp);
  }
  try {
    return dateTime.format(timestamp, DATE_FORMAT, user.timeZoneId);
  } catch {
    return events.utcDate(timestamp);
  }
}

function assignees(issue: Issue, mapping: FieldMapping): Record<string, User> {
  const users: Record<string, User> = {};
  const value = fieldValue(issue, mapping.assignee) as AssigneeValue | null;
  if (!value) {
    return users;
  }
  if (value.login) {
    users[value.login] = value as User;
  } else if (typeof value.forEach === 'function') {
    value.forEach((user) => {
      if (user && user.login) {
        users[user.login] = user;
      }
    });
  }
  return users;
}

function summaryState(settings: Settings, issue: Issue): SummaryState | null {
  const description = issue.description;
  if (!summaries.isConfigured(settings) || !summaries.isWorthSummarizing(description)) {
    return null;
  }
  const hash = summaries.fingerprint(settings, issue.summary, description);
  const cached = parseJson<SummaryCache>(issue.extensionProperties.calendarSyncSummary);
  const day = events.utcDate(Date.now());
  const count = cached && cached.day === day ? Number(cached.count) || 0 : 0;
  const state = {hash: hash, day: day, count: count, description: description};
  const current = !!cached && cached.hash === hash;
  if (cached && current && cached.text) {
    return Object.assign(state, {text: cached.text, stale: null, due: false});
  }
  const waiting = !!cached && current && typeof cached.failedAt === 'number' && Date.now() - cached.failedAt < SUMMARY_RETRY_DELAY;
  return Object.assign(state, {
    text: null,
    stale: cached && cached.text ? cached.text : null,
    due: !waiting && count < MAX_SUMMARIES_PER_DAY
  });
}

function readSummary(settings: Settings, issue: Issue, mode: SummaryMode): string | null {
  const state = summaryState(settings, issue);
  if (!state || !state.due) {
    return state ? state.text : null;
  }
  if (mode === 'defer' && state.stale) {
    return state.stale;
  }
  const usage: SummaryCache = {hash: state.hash, day: state.day, count: state.count + 1};
  try {
    const text = summaries.summarize(settings, issue.summary, state.description);
    issue.extensionProperties.calendarSyncSummary = JSON.stringify(Object.assign(usage, {text: text}));
    return text;
  } catch (e) {
    console.warn(common.LOG_PREFIX + 'summarizing ' + issue.id + ' failed: ' + i18n.errorMessage('en', e));
    issue.extensionProperties.calendarSyncSummary = JSON.stringify(Object.assign(usage, {failedAt: Date.now()}));
    return null;
  }
}

function summaryReader(settings: Settings, issue: Issue, mode: SummaryMode): SummaryReader {
  const state: {loaded: boolean; text: string | null} = {loaded: false, text: null};
  return () => {
    if (!state.loaded) {
      state.loaded = true;
      state.text = readSummary(settings, issue, mode);
    }
    return state.text;
  };
}

function eventInput(issue: Issue, user: User, project: ProjectMapping): EventInput {
  const start = fieldValue(issue, project.mapping.start);
  const end = fieldValue(issue, project.mapping.end);
  const startType = fieldTypeOf(project, project.mapping.start);
  return {
    issueId: issue.id,
    summary: issue.summary,
    description: issue.description,
    url: issue.url,
    resolved: !!issue.resolved,
    confidential: project.confidential === true,
    startTimestamp: typeof start === 'number' ? start : null,
    startHasTime: startType === 'dateTime',
    startDate: localDate(start, startType, user),
    endDate: localDate(end, fieldTypeOf(project, project.mapping.end), user),
    estimateMinutes: periodMinutes(fieldValue(issue, project.mapping.estimation))
  };
}

function wantedEvent(input: EventInput, preferences: Preferences, summary: SummaryReader): CalendarEvent | null {
  if (!events.isWanted(input, preferences)) {
    return null;
  }
  const text = summary();
  return events.build(text ? Object.assign(input, {description: text}) : input, preferences);
}

function deleteEvent(settings: Settings, user: User, entry: EventEntry): void {
  const connection = common.readAccount(user);
  if (!connection || connection.provider.id !== entry.provider) {
    return;
  }
  const provider = connection.provider;
  common.call(settings, user, provider, provider.deleteEventRequest(entry.calendarId, entry.eventId), [STATUS_NOT_FOUND, STATUS_GONE]);
}

function upsertEvent(settings: Settings, user: User, provider: Provider, target: EventTarget, event: CalendarEvent): string {
  const missing = [STATUS_NOT_FOUND, STATUS_GONE];
  const insert = (eventId: string, tolerated: number[]) => common.call(
    settings, user, provider, provider.insertEventRequest(target.calendarId, eventId, event), tolerated
  ).code;
  const update = () => common.call(
    settings, user, provider, provider.updateEventRequest(target.calendarId, target.eventId, event), missing
  ).code;
  if (!target.known && insert(target.eventId, [STATUS_CONFLICT]) !== STATUS_CONFLICT) {
    return target.eventId;
  }
  if (missing.indexOf(update()) === -1) {
    return target.eventId;
  }
  insert(target.freshId, []);
  return target.freshId;
}

function activeCalendar(issue: Issue, user: User | null, isAssignee: boolean): ActiveCalendar | null {
  const connection = user ? common.readAccount(user) : null;
  const preferences = user ? common.readPreferences(user) : null;
  const calendarId = preferences && preferences.enabled ? preferences.calendarId : null;
  if (!user || !connection || !preferences || !isAssignee || !calendarId || !issue.isVisibleTo(user)) {
    return null;
  }
  return {user: user, provider: connection.provider, preferences: preferences, calendarId: calendarId};
}

function wantedTarget(issue: Issue, project: ProjectMapping, user: User | null, isAssignee: boolean, summary: SummaryReader): SyncTarget | null {
  const active = activeCalendar(issue, user, isAssignee);
  const event = active ? wantedEvent(eventInput(issue, active.user, project), active.preferences, summary) : null;
  return active && event
    ? {provider: active.provider, calendarId: active.calendarId, event: event, hash: events.fingerprint(active.calendarId, event)}
    : null;
}

function matchingEntry(existing: EventEntry | null, target: SyncTarget | null): EventEntry | null {
  return existing && target && existing.provider === target.provider.id && existing.calendarId === target.calendarId ? existing : null;
}

function syncUser(
  settings: Settings, issue: Issue, project: ProjectMapping, user: User | null, isAssignee: boolean,
  existing: EventEntry | null, summary: SummaryReader
): EventEntry | null {
  const target = wantedTarget(issue, project, user, isAssignee, summary);
  const known = matchingEntry(existing, target);
  if (existing && !known && user) {
    deleteEvent(settings, user, existing);
  }
  if (!target || !user) {
    return null;
  }
  if (known && known.hash === target.hash) {
    return known;
  }
  const eventId = upsertEvent(settings, user, target.provider, {
    calendarId: target.calendarId,
    eventId: known ? known.eventId : events.eventId(issue.id, user.login),
    freshId: events.freshEventId(issue.id, user.login),
    known: !!known
  }, target.event);
  return {provider: target.provider.id, calendarId: target.calendarId, eventId: eventId, hash: target.hash};
}

export function isUpToDate(settings: Settings, issue: Issue, project: ProjectMapping, user: User): boolean {
  const state = parseJson<Record<string, EventEntry>>(issue.extensionProperties.calendarSyncEvents) || {};
  const existing = state[user.login] || null;
  const isAssignee = issue.isReported && user.login in assignees(issue, project.mapping);
  if (!existing) {
    const active = activeCalendar(issue, user, isAssignee);
    return !active || !events.isWanted(eventInput(issue, user, project), active.preferences);
  }
  const pending = {due: false};
  const target = wantedTarget(issue, project, user, isAssignee, () => {
    const summary = summaryState(settings, issue);
    pending.due = !!summary && summary.due;
    return summary ? summary.text : null;
  });
  if (pending.due) {
    return false;
  }
  if (!target) {
    return !existing;
  }
  const known = matchingEntry(existing, target);
  return !!known && known.hash === target.hash;
}

function findUser(login: string): User | null {
  try {
    return entities.User.findByLogin(login);
  } catch {
    return null;
  }
}

export function syncIssue(settings: Settings, issue: Issue, onlyLogin: string | null, mode: SummaryMode = 'request'): SyncResult {
  const project = common.readMapping(issue.project);
  const stored = issue.extensionProperties.calendarSyncEvents || null;
  const state = parseJson<Record<string, EventEntry>>(stored) || {};
  const targets = issue.isReported ? assignees(issue, project.mapping) : {};
  const logins = Object.keys(state).concat(Object.keys(targets).filter((login) => !(login in state)));
  const summary = summaryReader(settings, issue, mode);
  const result: SyncResult = {synced: 0, failed: 0, limited: 0};
  logins.filter((login) => !onlyLogin || login === onlyLogin).forEach((login) => {
    const user = targets[login] || findUser(login);
    try {
      const entry = syncUser(settings, issue, project, user, login in targets, state[login] || null, summary);
      if (entry) {
        state[login] = entry;
        result.synced++;
      } else {
        delete state[login];
      }
    } catch (e) {
      if (i18n.errorDetails(e).i18nKey === RATE_LIMIT_ERROR) {
        result.limited++;
      } else {
        result.failed++;
      }
      console.warn(common.LOG_PREFIX + 'syncing ' + issue.id + ' for ' + login + ' failed: ' + i18n.errorMessage('en', e));
    }
  });
  const next = Object.keys(state).length > 0 ? JSON.stringify(state) : null;
  if (next !== stored) {
    issue.extensionProperties.calendarSyncEvents = next;
  }
  return result;
}

export function removeEvents(settings: Settings, stored: unknown): void {
  const state = parseJson<Record<string, EventEntry>>(stored) || {};
  Object.keys(state).forEach((login) => {
    const user = findUser(login);
    if (!user) {
      return;
    }
    try {
      deleteEvent(settings, user, state[login]);
    } catch (e) {
      console.warn(common.LOG_PREFIX + 'removing the event of ' + login + ' failed: ' + i18n.errorMessage('en', e));
    }
  });
}

function isChanged(issue: Issue, name: string): boolean {
  if (!name) {
    return false;
  }
  try {
    return issue.fields.isChanged(name);
  } catch {
    return true;
  }
}

function isVisibilityChanged(issue: Issue): boolean {
  return VISIBILITY_PROPERTIES.some((name) => {
    try {
      return issue.isChanged(name);
    } catch {
      return false;
    }
  });
}

export function isRelevantChange(issue: Issue): boolean {
  if (issue.becomesReported || issue.becomesResolved || issue.becomesUnresolved ||
    issue.isChanged('summary') || issue.isChanged('description') || issue.isChanged('project') ||
    isVisibilityChanged(issue)) {
    return true;
  }
  return common.mappedFields(issue.project).some((name) => isChanged(issue, name));
}
