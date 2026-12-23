import * as search from '@jetbrains/youtrack-scripting-api/search';
import type {Project, User, WatchFolder} from '@jetbrains/youtrack-scripting-api/entities';
import * as common from './common';
import * as i18n from './i18n';

export const MAX_PLANNED_ISSUES = 500;

function searchFolder(project: Project): WatchFolder {
  return project as unknown as WatchFolder;
}

export function projectIssues(project: Project, user: User, limit: number): string[] {
  const ids: string[] = [];
  if (project.isArchived || limit <= 0) {
    return ids;
  }
  const mapping = common.readMapping(project).mapping;
  if (!mapping.start || !mapping.assignee) {
    return ids;
  }
  const query = mapping.assignee + ': {' + user.login + '} #Unresolved has: {' + mapping.start + '}';
  try {
    search.search(searchFolder(project), query, user).forEach((issue) => {
      if (ids.length < limit) {
        ids.push(issue.id);
      }
    });
  } catch (e) {
    console.warn(common.LOG_PREFIX + 'searching ' + project.key + ' failed: ' + i18n.errorDetails(e).message);
  }
  return ids;
}
