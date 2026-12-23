import * as entities from '@jetbrains/youtrack-scripting-api/entities';
import * as engine from './engine';

export const rule = entities.Issue.onChange({
  title: 'Remove the calendar events of deleted issues',
  runOn: {
    removal: true
  },
  guard: (ctx) => ctx.issue.becomesRemoved && !!ctx.issue.extensionProperties.calendarSyncEvents,
  action: (ctx) => {
    ctx.store('events', ctx.issue.extensionProperties.calendarSyncEvents);
    ctx.invokeAsync('removeEvents');
  },
  asyncFunctions: {
    removeEvents: (ctx) => {
      engine.removeEvents(ctx.settings || {}, ctx.load('events'));
    }
  },
  requirements: {}
});
