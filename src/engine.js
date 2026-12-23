const entities = require('@jetbrains/youtrack-scripting-api/entities');
const dateTime = require('@jetbrains/youtrack-scripting-api/date-time');
const common = require('./common');
const summaries = require('./summaries');
const events = require('./events');
const i18n = require('./i18n');

const MINUTES_PER_DAY = 8 * 60;
const DAYS_PER_WEEK = 5;
const STATUS_NOT_FOUND = 404;
const STATUS_CONFLICT = 409;
const STATUS_GONE = 410;
const DATE_FORMAT = 'yyyy-MM-dd';
const SUMMARY_RETRY_DELAY = 10 * 60 * 1000;
const MAX_SUMMARIES_PER_DAY = 20;
const VISIBILITY_PROPERTIES = ['permittedGroups', 'permittedUsers'];

function fieldValue(issue, name) {
  if (!name) {
    return null;
  }
  try {
    const value = issue.fields[name];
    return value === undefined ? null : value;
  } catch {
    return null;
  }
}

function periodPart(period, method) {
  return typeof period[method] === 'function' ? Number(period[method]()) || 0 : 0;
}

function periodMinutes(period) {
  if (!period || typeof period.getMinutes !== 'function') {
    return 0;
  }
  const days = periodPart(period, 'getDays') + DAYS_PER_WEEK * periodPart(period, 'getWeeks');
  return periodPart(period, 'getMinutes') + 60 * periodPart(period, 'getHours') + MINUTES_PER_DAY * days;
}

function localDate(timestamp, type, user) {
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

function assignees(issue, mapping) {
  const users = {};
  const value = fieldValue(issue, mapping.assignee);
  if (!value) {
    return users;
  }
  if (value.login) {
    users[value.login] = value;
  } else if (typeof value.forEach === 'function') {
    value.forEach((user) => {
      if (user && user.login) {
        users[user.login] = user;
      }
    });
  }
  return users;
}

function readSummary(settings, issue) {
  if (!summaries.isConfigured(settings) || !summaries.isWorthSummarizing(issue.description)) {
    return null;
  }
  const hash = summaries.fingerprint(settings, issue.summary, issue.description);
  const cached = common.parseJson(issue.extensionProperties.calendarSyncSummary, null);
  if (cached && cached.hash === hash && cached.text) {
    return cached.text;
  }
  if (cached && cached.hash === hash && Date.now() - cached.failedAt < SUMMARY_RETRY_DELAY) {
    return null;
  }
  const day = events.utcDate(Date.now());
  const count = cached && cached.day === day ? Number(cached.count) || 0 : 0;
  if (count >= MAX_SUMMARIES_PER_DAY) {
    return null;
  }
  const usage = {hash: hash, day: day, count: count + 1};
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

function summaryReader(settings, issue) {
  const state = {loaded: false, text: null};
  return () => {
    if (!state.loaded) {
      state.loaded = true;
      state.text = readSummary(settings, issue);
    }
    return state.text;
  };
}

function wantedEvent(issue, user, project, preferences, summary) {
  const start = fieldValue(issue, project.mapping.start);
  const end = fieldValue(issue, project.mapping.end);
  const startType = project.types[project.mapping.start];
  const input = {
    issueId: issue.id,
    summary: issue.summary,
    description: issue.description,
    url: issue.url,
    resolved: !!issue.resolved,
    confidential: project.confidential === true,
    startTimestamp: typeof start === 'number' ? start : null,
    startHasTime: startType === 'dateTime',
    startDate: localDate(start, startType, user),
    endDate: localDate(end, project.types[project.mapping.end], user),
    estimateMinutes: periodMinutes(fieldValue(issue, project.mapping.estimation))
  };
  if (!events.isWanted(input, preferences)) {
    return null;
  }
  const text = summary();
  return events.build(text ? Object.assign(input, {description: text}) : input, preferences);
}

function deleteEvent(settings, user, entry) {
  const connection = common.readAccount(user);
  if (!connection || connection.provider.id !== entry.provider) {
    return;
  }
  const provider = connection.provider;
  common.call(settings, user, provider, provider.deleteEventRequest(entry.calendarId, entry.eventId), [STATUS_NOT_FOUND, STATUS_GONE]);
}

function upsertEvent(settings, user, provider, target, event) {
  const missing = [STATUS_NOT_FOUND, STATUS_GONE];
  const insert = (eventId, tolerated) => common.call(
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

function syncUser(settings, issue, project, user, isAssignee, existing, summary) {
  const connection = user ? common.readAccount(user) : null;
  const preferences = user ? common.readPreferences(user) : null;
  const active = !!connection && isAssignee && preferences.enabled && issue.isVisibleTo(user);
  const event = active ? wantedEvent(issue, user, project, preferences, summary) : null;
  const sameTarget = !!existing && !!event && existing.provider === connection.provider.id &&
    existing.calendarId === preferences.calendarId;
  if (existing && !sameTarget && user) {
    deleteEvent(settings, user, existing);
  }
  if (!event) {
    return null;
  }
  const hash = events.fingerprint(preferences.calendarId, event);
  if (sameTarget && existing.hash === hash) {
    return existing;
  }
  const eventId = upsertEvent(settings, user, connection.provider, {
    calendarId: preferences.calendarId,
    eventId: sameTarget ? existing.eventId : events.eventId(issue.id, user.login),
    freshId: events.freshEventId(issue.id, user.login),
    known: sameTarget
  }, event);
  return {provider: connection.provider.id, calendarId: preferences.calendarId, eventId: eventId, hash: hash};
}

function findUser(login) {
  try {
    return entities.User.findByLogin(login);
  } catch {
    return null;
  }
}

function syncIssue(settings, issue, onlyLogin) {
  const project = common.readMapping(issue.project);
  const stored = issue.extensionProperties.calendarSyncEvents || null;
  const state = common.parseJson(stored, {}) || {};
  const targets = issue.isReported ? assignees(issue, project.mapping) : {};
  const logins = Object.keys(state).concat(Object.keys(targets).filter((login) => !(login in state)));
  const summary = summaryReader(settings, issue);
  const result = {synced: 0, failed: 0};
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

function removeEvents(settings, stored) {
  const state = common.parseJson(stored, {}) || {};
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

function isChanged(issue, name) {
  if (!name) {
    return false;
  }
  try {
    return issue.fields.isChanged(name);
  } catch {
    return true;
  }
}

function isVisibilityChanged(issue) {
  return VISIBILITY_PROPERTIES.some((name) => {
    try {
      return issue.isChanged(name);
    } catch {
      return false;
    }
  });
}

function isRelevantChange(issue) {
  if (issue.becomesReported || issue.becomesResolved || issue.becomesUnresolved ||
    issue.isChanged('summary') || issue.isChanged('description') || issue.isChanged('project') ||
    isVisibilityChanged(issue)) {
    return true;
  }
  return common.mappedFields(issue.project).some((name) => isChanged(issue, name));
}

exports.syncIssue = syncIssue;
exports.removeEvents = removeEvents;
exports.isRelevantChange = isRelevantChange;
