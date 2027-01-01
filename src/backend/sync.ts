import * as entities from '@jetbrains/youtrack-scripting-api/entities';
import * as common from './common';
import * as engine from './engine';

const DEBOUNCE = 5000;

export const rule = entities.Issue.onChange({
  title: 'Sync issue to the calendars of its assignees',
  guard: (ctx) => ctx.issue.isReported && engine.isRelevantChange(ctx.issue),
  action: (ctx) => {
    common.markProject(ctx.issue.project);
    ctx.invokeAsync('syncIssue', DEBOUNCE, 'calendar-sync-' + ctx.issue.id);
  },
  asyncFunctions: {
    syncIssue: (ctx) => {
      if (ctx.issue) {
        engine.syncIssue(ctx.settings || {}, ctx.issue, null, 'defer');
      }
    }
  },
  requirements: {}
});
