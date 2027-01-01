import * as entities from '@jetbrains/youtrack-scripting-api/entities';
import type {Issue, User} from '@jetbrains/youtrack-scripting-api/entities';
import * as common from './common';
import type {GlobalContext, Handler} from './common';
import * as engine from './engine';
import * as planning from './planning';
import * as i18n from './i18n';
import type {Language} from './i18n';
import type {AccountStatus, CalendarInfo, ResyncPlan, Settings, SyncResult} from './model';
import type {Provider} from './providers';

const MAX_ISSUES_PER_RUN = 10;

function statusResult(ctx: GlobalContext, lang: Language, calendars: CalendarInfo[] | null): AccountStatus {
  const result = common.accountStatus(ctx.currentUser, lang, ctx.settings);
  if (calendars) {
    result.calendars = calendars;
  }
  return result;
}

function connectedProvider(ctx: GlobalContext): Provider {
  const connection = common.readAccount(common.requireUser(ctx.currentUser));
  if (!connection) {
    return i18n.fail('notConnected');
  }
  return connection.provider;
}

function plannedIssues(settings: Settings, user: User): ResyncPlan {
  const plan: ResyncPlan = {issues: [], projects: [], current: 0};
  const deadline = planning.checkDeadline();
  entities.Project.findByExtensionProperties({calendarSyncActive: true}).forEach((project) => {
    const planned = planning.projectIssues(settings, project, user, planning.MAX_PLANNED_ISSUES - plan.issues.length, deadline);
    plan.projects.push(project.key);
    plan.issues = plan.issues.concat(planned.issues);
    plan.current += planned.current;
  });
  return plan;
}

function findIssue(id: unknown, user: User): Issue | null {
  try {
    const issue = typeof id === 'string' ? entities.Issue.findById(id) : null;
    return issue && issue.isVisibleTo(user) ? issue : null;
  } catch {
    return null;
  }
}

function runSync(ctx: GlobalContext, ids: unknown): SyncResult {
  const user = common.requireUser(ctx.currentUser);
  if (!Array.isArray(ids) || ids.length > MAX_ISSUES_PER_RUN) {
    return i18n.fail('tooManyIssues', {max: MAX_ISSUES_PER_RUN});
  }
  const result: SyncResult = {synced: 0, failed: 0, limited: 0};
  ids.forEach((id: unknown) => {
    const issue = findIssue(id, user);
    if (!issue) {
      return;
    }
    common.markProject(issue.project);
    const outcome = engine.syncIssue(ctx.settings, issue, user.login);
    result.synced += outcome.synced;
    result.failed += outcome.failed;
    result.limited += outcome.limited;
  });
  return result;
}

export const httpHandler: Handler<GlobalContext> = {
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
          const unconfirmed = common.disconnect(ctx.settings, common.requireUser(ctx.currentUser));
          return Object.assign(statusResult(ctx, lang, null), unconfirmed ? {revocationUnconfirmed: unconfirmed} : {});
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
          common.prepareLongRun(ctx.settings, ctx.currentUser, connectedProvider(ctx));
          return plannedIssues(ctx.settings, ctx.currentUser);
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
