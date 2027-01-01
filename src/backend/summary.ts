import * as entities from '@jetbrains/youtrack-scripting-api/entities';
import * as engine from './engine';
import * as summaries from './summaries';

const DEBOUNCE = 2 * 60 * 1000;

export const rule = entities.Issue.onChange({
  title: 'Renew the summary of an issue once its changes have settled',
  guard: (ctx) => ctx.issue.isReported && engine.isRelevantChange(ctx.issue) &&
    summaries.isWorthSummarizing(ctx.issue.description),
  action: (ctx) => {
    if (summaries.isConfigured(ctx.settings || {})) {
      ctx.invokeAsync('refreshSummary', DEBOUNCE, 'calendar-sync-summary-' + ctx.issue.id);
    }
  },
  asyncFunctions: {
    refreshSummary: (ctx) => {
      if (ctx.issue) {
        engine.syncIssue(ctx.settings || {}, ctx.issue, null, 'request');
      }
    }
  },
  requirements: {}
});
