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

type SummaryReader = () => string | null;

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

function readSummary(settings: Settings, issue: Issue): string | null {
  if (!summaries.isConfigured(settings) || !summaries.isWorthSummarizing(issue.description)) {
    return null;
  }
  const hash = summaries.fingerprint(settings, issue.summary, issue.description);
  const cached = parseJson<SummaryCache>(issue.extensionProperties.calendarSyncSummary);
  if (cached && cached.hash === hash && cached.text) {
    return cached.text;
  }
  if (cached && cached.hash === hash && typeof cached.failedAt === 'number' && Date.now() - cached.failedAt < SUMMARY_RETRY_DELAY) {
    return null;
  }
  const day = events.utcDate(Date.now());
  const count = cached && cached.day === day ? Number(cached.count) || 0 : 0;
  if (count >= MAX_SUMMARIES_PER_DAY) {
    return null;
  }
  const usage: SummaryCache = {hash: hash, day: day, count: count + 1};
  try {
    const text = summaries.summarize(settings, issue.summary, issue.description);
    issue.extensionProperties.calendarSyncSummary = JSON.stringify(Object.assign(usage, {text: text}));
    return text;
  } catch (e) {
    console.warn(common.LOG_PREFIX + 'summarizing ' + issue.id + ' failed: ' + i18n.errorMessage('en', e));
    issue.extensionProperties.calendarSyncSummary = JSON.stringify(Object.assign(usage, {failedAt: Date.now()}));
    return null;
  }
}

function summaryReader(settings: Settings, issue: Issue): SummaryReader {
  const state: {loaded: boolean; text: string | null} = {loaded: false, text: null};
  return () => {
    if (!state.loaded) {
      state.loaded = true;
      state.text = readSummary(settings, issue);
    }
    return state.text;
  };
}

function wantedEvent(issue: Issue, user: User, project: ProjectMapping, preferences: Preferences, summary: SummaryReader): CalendarEvent | null {
  const start = fieldValue(issue, project.mapping.start);
  const end = fieldValue(issue, project.mapping.end);
  const startType = fieldTypeOf(project, project.mapping.start);
  const input: EventInput = {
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

function syncUser(
  settings: Settings, issue: Issue, project: ProjectMapping, user: User | null, isAssignee: boolean,
  existing: EventEntry | null, summary: SummaryReader
): EventEntry | null {
  const connection = user ? common.readAccount(user) : null;
  const preferences = user ? common.readPreferences(user) : null;
  const calendarId = preferences && preferences.enabled ? preferences.calendarId : null;
  const active = !!user && !!connection && isAssignee && !!calendarId && issue.isVisibleTo(user);
  const event = active && user && preferences ? wantedEvent(issue, user, project, preferences, summary) : null;
  const known = existing && event && connection && existing.provider === connection.provider.id &&
    existing.calendarId === calendarId ? existing : null;
  if (existing && !known && user) {
    deleteEvent(settings, user, existing);
  }
  if (!event || !user || !connection || !calendarId) {
    return null;
  }
  const hash = events.fingerprint(calendarId, event);
  if (known && known.hash === hash) {
    return known;
  }
  const eventId = upsertEvent(settings, user, connection.provider, {
    calendarId: calendarId,
    eventId: known ? known.eventId : events.eventId(issue.id, user.login),
    freshId: events.freshEventId(issue.id, user.login),
    known: !!known
  }, event);
  return {provider: connection.provider.id, calendarId: calendarId, eventId: eventId, hash: hash};
}

function findUser(login: string): User | null {
  try {
    return entities.User.findByLogin(login);
  } catch {
    return null;
  }
}

export function syncIssue(settings: Settings, issue: Issue, onlyLogin: string | null): SyncResult {
  const project = common.readMapping(issue.project);
  const stored = issue.extensionProperties.calendarSyncEvents || null;
  const state = parseJson<Record<string, EventEntry>>(stored) || {};
  const targets = issue.isReported ? assignees(issue, project.mapping) : {};
  const logins = Object.keys(state).concat(Object.keys(targets).filter((login) => !(login in state)));
  const summary = summaryReader(settings, issue);
  const result: SyncResult = {synced: 0, failed: 0};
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
      result.failed++;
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
