const entities = require('@jetbrains/youtrack-scripting-api/entities');
const engine = require('./engine');

exports.rule = entities.Issue.onChange({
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
      engine.removeEvents(ctx.settings, ctx.load('events'));
    }
  },
  requirements: {}
});
