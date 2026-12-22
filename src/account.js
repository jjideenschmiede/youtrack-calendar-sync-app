const entities = require('@jetbrains/youtrack-scripting-api/entities');
const search = require('@jetbrains/youtrack-scripting-api/search');
const common = require('./common');
const engine = require('./engine');
const i18n = require('./i18n');

const MAX_PLANNED_ISSUES = 500;
const MAX_ISSUES_PER_RUN = 10;

function statusResult(ctx, lang, calendars) {
  const result = common.accountStatus(ctx.currentUser, lang, ctx.settings);
  if (calendars) {
    result.calendars = calendars;
  }
  return result;
}

function connectedProvider(ctx) {
  const connection = common.readAccount(common.requireUser(ctx.currentUser));
  if (!connection) {
    i18n.fail('notConnected');
  }
  return connection.provider;
}

function plannedIssues(user) {
  const ids = [];
  entities.Project.findByExtensionProperties({calendarSyncActive: true}).forEach((project) => {
    if (project.isArchived || ids.length >= MAX_PLANNED_ISSUES) {
      return;
    }
    const mapping = common.readMapping(project).mapping;
    if (!mapping.start || !mapping.assignee) {
      return;
    }
    const query = mapping.assignee + ': {' + user.login + '} #Unresolved has: {' + mapping.start + '}';
    try {
      search.search(project, query, user).forEach((issue) => {
        if (ids.length < MAX_PLANNED_ISSUES) {
          ids.push(issue.id);
        }
      });
    } catch (e) {
      console.warn(common.LOG_PREFIX + 'searching ' + project.key + ' failed: ' + (e && e.message));
    }
  });
  return ids;
}

function findIssue(id, user) {
  try {
    const issue = typeof id === 'string' ? entities.Issue.findById(id) : null;
    return issue && issue.isVisibleTo(user) ? issue : null;
  } catch {
    return null;
  }
}

function runSync(ctx, ids) {
  const user = common.requireUser(ctx.currentUser);
  if (!Array.isArray(ids) || ids.length > MAX_ISSUES_PER_RUN) {
    i18n.fail('tooManyIssues', {max: MAX_ISSUES_PER_RUN});
  }
  const result = {synced: 0, failed: 0};
  ids.forEach((id) => {
    const issue = findIssue(id, user);
    if (!issue) {
      return;
    }
    const outcome = engine.syncIssue(ctx.settings, issue, user.login);
    result.synced += outcome.synced;
    result.failed += outcome.failed;
  });
  return result;
}

exports.httpHandler = {
  endpoints: [
    {
      scope: 'global',
      method: 'GET',
      path: 'status',
      handle: (ctx) => {
        common.respond(ctx, (lang) => statusResult(ctx, lang, null));
      }
    },
    {
      scope: 'global',
      method: 'POST',
      path: 'oauth/start',
      handle: (ctx) => {
        common.respond(ctx, () => {
          const body = common.requestBody(ctx);
          common.requireUser(ctx.currentUser);
          return common.oauthAuthorization(ctx.settings, common.findProvider(body.provider), body.redirectUri);
        });
      }
    },
    {
      scope: 'global',
      method: 'POST',
      path: 'connect',
      handle: (ctx) => {
        common.respond(ctx, (lang) => {
          const body = common.requestBody(ctx);
          const user = common.requireUser(ctx.currentUser);
          return statusResult(ctx, lang, common.connect(ctx.settings, user, common.findProvider(body.provider), body.oauth));
        });
      }
    },
    {
      scope: 'global',
      method: 'POST',
      path: 'disconnect',
      handle: (ctx) => {
        common.respond(ctx, (lang) => {
          common.disconnect(ctx.settings, common.requireUser(ctx.currentUser));
          return statusResult(ctx, lang, null);
        });
      }
    },
    {
      scope: 'global',
      method: 'POST',
      path: 'calendars',
      handle: (ctx) => {
        common.respond(ctx, () => ({
          calendars: common.listCalendars(ctx.settings, ctx.currentUser, connectedProvider(ctx))
        }));
      }
    },
    {
      scope: 'global',
      method: 'POST',
      path: 'calendars/create',
      handle: (ctx) => {
        common.respond(ctx, () => ({
          calendar: common.createCalendar(ctx.settings, common.requireUser(ctx.currentUser), common.requestBody(ctx).name)
        }));
      }
    },
    {
      scope: 'global',
      method: 'POST',
      path: 'preferences',
      handle: (ctx) => {
        common.respond(ctx, (lang) => {
          common.savePreferences(ctx.settings, common.requireUser(ctx.currentUser), common.requestBody(ctx));
          return statusResult(ctx, lang, null);
        });
      }
    },
    {
      scope: 'global',
      method: 'POST',
      path: 'resync/plan',
      handle: (ctx) => {
        common.respond(ctx, () => {
          connectedProvider(ctx);
          return {issues: plannedIssues(ctx.currentUser)};
        });
      }
    },
    {
      scope: 'global',
      method: 'POST',
      path: 'resync/run',
      handle: (ctx) => {
        common.respond(ctx, () => runSync(ctx, common.requestBody(ctx).issues));
      }
    }
  ]
};
