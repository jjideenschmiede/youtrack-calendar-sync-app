import assert from 'node:assert/strict';
import {test} from 'node:test';
import {load} from './support.ts';

interface Scheduled {
  name: string;
  delay?: number;
  key?: string;
}

interface RuleContext {
  issue: object;
  settings: object;
  store: (key: string, value: unknown) => void;
  invokeAsync: (name: string, delay?: number, key?: string) => void;
}

interface Rule {
  guard: (ctx: RuleContext) => boolean;
  action: (ctx: RuleContext) => void;
  asyncFunctions: Record<string, unknown>;
}

const LONG_DESCRIPTION = 'x'.repeat(700);

function stubs(summariesConfigured: boolean) {
  return {
    '@jetbrains/youtrack-scripting-api/entities': {Issue: {onChange: (rule: Rule) => rule}},
    './common': {markProject: () => undefined},
    './engine': {isRelevantChange: () => true, syncIssue: () => undefined, removeEvents: () => undefined},
    './summaries': {
      isConfigured: () => summariesConfigured,
      isWorthSummarizing: (description: string | null) => !!description && description.length >= 600
    }
  };
}

function context(description: string) {
  const scheduled: Scheduled[] = [];
  const ctx: RuleContext = {
    issue: {
      id: '1-1', isReported: true, becomesRemoved: true, description, project: {},
      extensionProperties: {calendarSyncEvents: '{}'}
    },
    settings: {},
    store: () => undefined,
    invokeAsync: (name, delay, key) => {
      assert.equal(scheduled.length, 0, 'YouTrack allows only one async call per rule action');
      scheduled.push({name, delay, key});
    }
  };
  return {ctx, scheduled};
}

function run(name: 'sync' | 'summary' | 'removal', description: string, summariesConfigured = true): Scheduled[] {
  const rule = load(name, stubs(summariesConfigured)).rule as Rule;
  const {ctx, scheduled} = context(description);
  if (rule.guard(ctx)) {
    rule.action(ctx);
  }
  scheduled.forEach(call => assert.ok(call.name in rule.asyncFunctions));
  return scheduled;
}

test('schedules exactly one delayed sync for a changed issue, also with a long description', () => {
  assert.deepEqual(run('sync', LONG_DESCRIPTION), [{name: 'syncIssue', delay: 5000, key: 'calendar-sync-1-1'}]);
  assert.deepEqual(run('sync', 'short'), [{name: 'syncIssue', delay: 5000, key: 'calendar-sync-1-1'}]);
});

test('schedules the renewal of the summary in its own rule and only for long descriptions', () => {
  assert.deepEqual(run('summary', LONG_DESCRIPTION), [{name: 'refreshSummary', delay: 120000, key: 'calendar-sync-summary-1-1'}]);
  assert.deepEqual(run('summary', 'short'), []);
  assert.deepEqual(run('summary', LONG_DESCRIPTION, false), []);
});

test('schedules one call to remove the events of a deleted issue', () => {
  assert.deepEqual(run('removal', 'short'), [{name: 'removeEvents', delay: undefined, key: undefined}]);
});
