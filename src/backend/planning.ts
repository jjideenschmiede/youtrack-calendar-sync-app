import * as search from '@jetbrains/youtrack-scripting-api/search';
import type {Issue, Project, User, WatchFolder} from '@jetbrains/youtrack-scripting-api/entities';
import * as common from './common';
import type {ProjectMapping} from './common';
import * as engine from './engine';
import * as i18n from './i18n';
import type {ProjectPlan, Settings} from './model';

export const MAX_PLANNED_ISSUES = 500;
const CHECK_BUDGET = 5000;

function searchFolder(project: Project): WatchFolder {
  return project as unknown as WatchFolder;
}

export function checkDeadline(): number {
  return Date.now() + CHECK_BUDGET;
}

function needsSync(settings: Settings, issue: Issue, mapping: ProjectMapping, user: User, deadline: number): boolean {
  if (Date.now() >= deadline) {
    return true;
  }
  try {
    return !engine.isUpToDate(settings, issue, mapping, user);
  } catch {
    return true;
  }
}

export function projectIssues(settings: Settings, project: Project, user: User, limit: number, deadline: number): ProjectPlan {
  const plan: ProjectPlan = {issues: [], current: 0};
  if (project.isArchived || limit <= 0) {
    return plan;
  }
  const mapping = common.readMapping(project);
  if (!mapping.mapping.start || !mapping.mapping.assignee) {
    return plan;
  }
  const query = mapping.mapping.assignee + ': {' + user.login + '} #Unresolved has: {' + mapping.mapping.start + '}';
  try {
    search.search(searchFolder(project), query, user).forEach((issue) => {
      if (plan.issues.length >= limit) {
        return;
      }
      if (needsSync(settings, issue, mapping, user, deadline)) {
        plan.issues.push(issue.id);
      } else {
        plan.current++;
      }
    });
  } catch (e) {
    console.warn(common.LOG_PREFIX + 'searching ' + project.key + ' failed: ' + i18n.errorDetails(e).message);
  }
  return plan;
}
