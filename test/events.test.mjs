import assert from 'node:assert/strict';
import {test} from 'node:test';
import {load} from './load.mjs';

const events = load('events');
const preferences = {timeBlocks: true, resolved: 'mark'};
const start = Date.UTC(2026, 11, 22, 9, 0, 0);
const base = {
  issueId: 'DEMO-1',
  summary: 'Write the concept',
  url: 'https://youtrack.example.com/issue/DEMO-1',
  resolved: false,
  startTimestamp: start,
  startHasTime: true,
  startDate: '2026-12-22',
  endDate: null,
  estimateMinutes: 90
};

test('builds a time block from start time and estimation', () => {
  const event = events.build(base, preferences);
  assert.equal(event.allDay, false);
  assert.equal(event.start, '2026-12-22T09:00:00.000Z');
  assert.equal(event.end, '2026-12-22T10:30:00.000Z');
  assert.equal(event.title, 'DEMO-1 Write the concept');
});

test('falls back to an all-day event without estimation', () => {
  const event = events.build({...base, estimateMinutes: 0}, preferences);
  assert.equal(event.allDay, true);
  assert.equal(event.startDate, '2026-12-22');
  assert.equal(event.endDate, '2026-12-23');
});

test('uses all-day events when time blocks are switched off', () => {
  assert.equal(events.build(base, {...preferences, timeBlocks: false}).allDay, true);
});

test('uses all-day events for date fields without a time', () => {
  assert.equal(events.build({...base, startHasTime: false}, preferences).allDay, true);
});

test('spans several days for estimations longer than a working day', () => {
  const event = events.build({...base, estimateMinutes: 20 * 60}, preferences);
  assert.equal(event.allDay, true);
  assert.equal(event.endDate, '2026-12-25');
});

test('spans from the start to the end date', () => {
  const event = events.build({...base, startHasTime: false, endDate: '2026-12-24'}, preferences);
  assert.equal(event.endDate, '2026-12-25');
});

test('ignores an end date before the start', () => {
  const event = events.build({...base, startHasTime: false, estimateMinutes: 0, endDate: '2026-12-01'}, preferences);
  assert.equal(event.endDate, '2026-12-23');
});

test('skips issues without a start date', () => {
  assert.equal(events.build({...base, startDate: null, startTimestamp: null}, preferences), null);
});

test('handles resolved issues according to the preference', () => {
  const resolved = {...base, resolved: true};
  assert.equal(events.build(resolved, {...preferences, resolved: 'remove'}), null);
  assert.equal(events.build(resolved, {...preferences, resolved: 'keep'}).done, false);
  const marked = events.build(resolved, preferences);
  assert.equal(marked.done, true);
  assert.ok(marked.title.endsWith('DEMO-1 Write the concept'));
  assert.notEqual(marked.title, 'DEMO-1 Write the concept');
});

test('changes the fingerprint when the event or calendar changes', () => {
  const event = events.build(base, preferences);
  const moved = events.build({...base, startTimestamp: start + 3600000}, preferences);
  assert.equal(events.fingerprint('a', event), events.fingerprint('a', events.build(base, preferences)));
  assert.notEqual(events.fingerprint('a', event), events.fingerprint('a', moved));
  assert.notEqual(events.fingerprint('a', event), events.fingerprint('b', event));
});

test('creates event ids that calendars accept', () => {
  const id = events.eventId('DEMO-1', 'jane.doe');
  assert.match(id, /^[0-9a-v]{5,1024}$/);
  assert.equal(id, events.eventId('DEMO-1', 'jane.doe'));
  assert.notEqual(id, events.eventId('DEMO-1', 'john.doe'));
});

test('renders the issue description as compact HTML and the link as location', () => {
  const description = [
    '## Goal', '', 'Publish the **new** terms, see [draft](https://example.com/draft).', '',
    '## Steps', '', '- [x] Review draft', '- [ ] Publish <page>', '', '* plain item', '* second item', '',
    '| A | B |', '|---|---|', '| 1 | 2 |', '', '```', 'code & line', '```'
  ].join('\n');
  const event = events.build({...base, description}, preferences);
  assert.equal(event.location, base.url);
  assert.equal(event.description, [
    '<b>Goal</b><br>Publish the <b>new</b> terms, see <a href="https://example.com/draft">draft</a>.',
    '<br><br><b>Steps</b><br>\u2705 Review draft<br>\u23F3 Publish',
    '<br><br>\u2022 plain item<br>\u2022 second item',
    '<br><br><b>A:</b> 1 \u00B7 <b>B:</b> 2<br><br>code &amp; line'
  ].join(''));
});

test('leaves the description empty without issue description and cuts long ones', () => {
  assert.equal(events.build(base, preferences).description, '');
  const long = events.build({...base, description: 'some words\n\n'.repeat(2000)}, preferences).description;
  assert.ok(long.length <= 7520);
  assert.ok(long.endsWith('some words<br><br>\u2026'));
  const cut = events.build({...base, description: '## A\n\n' + 'x'.repeat(7480) + '\n\n## B\n\ntail'}, preferences).description;
  assert.ok(cut.endsWith('x<br><br>\u2026'));
  const single = events.build({...base, description: 'long **word** '.repeat(900)}, preferences).description;
  assert.ok(single.length <= 7501);
  assert.ok(single.endsWith('\u2026'));
});

test('changes the fingerprint when the description changes', () => {
  const first = events.build({...base, description: 'one'}, preferences);
  const second = events.build({...base, description: 'two'}, preferences);
  assert.notEqual(events.fingerprint('a', first), events.fingerprint('a', second));
  assert.ok(events.fingerprint('a', first).length < 24);
});

test('links only to web and mail addresses', () => {
  const html = events.describe('[Draft](https://example.com/draft?a=1&b=2) [Mail](mailto:team@example.com) [Run](javascript:alert(1)) [File](data:text/html,x)');
  assert.ok(html.includes('<a href="https://example.com/draft?a=1&amp;b=2">Draft</a>'));
  assert.ok(html.includes('<a href="mailto:team@example.com">Mail</a>'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(!html.includes('data:'));
  assert.ok(html.includes('Run'));
});
