const search = require('@jetbrains/youtrack-scripting-api/search');
const common = require('./common');

const MAX_PLANNED_ISSUES = 500;

function projectIssues(project, user, limit) {
  const ids = [];
  if (project.isArchived || limit <= 0) {
    return ids;
  }
  const mapping = common.readMapping(project).mapping;
  if (!mapping.start || !mapping.assignee) {
    return ids;
  }
  const query = mapping.assignee + ': {' + user.login + '} #Unresolved has: {' + mapping.start + '}';
  try {
    search.search(project, query, user).forEach((issue) => {
      if (ids.length < limit) {
        ids.push(issue.id);
      }
    });
  } catch (e) {
    console.warn(common.LOG_PREFIX + 'searching ' + project.key + ' failed: ' + (e && e.message));
  }
  return ids;
}

exports.MAX_PLANNED_ISSUES = MAX_PLANNED_ISSUES;
exports.projectIssues = projectIssues;
