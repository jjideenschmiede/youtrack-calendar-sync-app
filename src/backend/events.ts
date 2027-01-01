import type {ResolvedMode} from './model';

const DAY = 24 * 3600 * 1000;
const MINUTE = 60 * 1000;
const WORKDAY_MINUTES = 8 * 60;
const MAX_DAYS = 366;
const DONE_PREFIX = '\u2713 ';
const HEX = 16;
const DATE_LENGTH = 10;
const DESCRIPTION_LIMIT = 7500;
const ELLIPSIS = '\u2026';
const SAFE_LINK = /^(https?:\/\/|mailto:)/i;
const MARKUP = /[<>&"[*_~`]/;
const OPEN_TASK = '\u23F3 ';
const DONE_TASK = '\u2705 ';
const BULLET = '\u2022 ';
const CELL_SEPARATOR = ' \u00B7 ';
const FNV_OFFSET = 2166136261;
const FNV_PRIME = 16777619;

export interface EventInput {
  issueId: string;
  summary: string;
  description?: string | null;
  url: string;
  resolved: boolean;
  confidential?: boolean;
  startTimestamp: number | null;
  startHasTime: boolean;
  startDate: string | null;
  endDate: string | null;
  estimateMinutes: number;
}

export interface EventPreferences {
  timeBlocks: boolean;
  resolved: ResolvedMode;
}

interface EventDetails {
  issueId: string;
  title: string;
  description: string;
  location: string;
  done: boolean;
  confidential: boolean;
}

interface TimedEvent extends EventDetails {
  allDay: false;
  start: string;
  end: string;
}

interface AllDayEvent extends EventDetails {
  allDay: true;
  startDate: string;
  endDate: string;
}

export type CalendarEvent = TimedEvent | AllDayEvent;

type ScheduledInput = EventInput & {startDate: string};

interface TextBlock {
  type: 'text' | 'heading';
  html: string;
}

interface BlankBlock {
  type: 'blank';
}

interface RowBlock {
  type: 'row';
  cells: string[];
}

type RenderedBlock = TextBlock | BlankBlock;

interface Rendered {
  html: string;
  lengths: number[];
}

export function utcDate(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, DATE_LENGTH);
}

function addDays(date: string, days: number): string {
  return utcDate(new Date(date + 'T00:00:00Z').getTime() + days * DAY);
}

function daysBetween(fromDate: string, toDate: string): number {
  return Math.round((new Date(toDate + 'T00:00:00Z').getTime() - new Date(fromDate + 'T00:00:00Z').getTime()) / DAY);
}

function spanDays(input: ScheduledInput, estimate: number): number {
  if (input.endDate && input.endDate >= input.startDate) {
    return daysBetween(input.startDate, input.endDate) + 1;
  }
  return estimate > WORKDAY_MINUTES ? Math.ceil(estimate / WORKDAY_MINUTES) : 1;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(text: string): string {
  if (!MARKUP.test(text)) {
    return text.trim();
  }
  return escapeHtml(text.replace(/<[^>]+>/g, ''))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_match: string, label: string, url: string) => (SAFE_LINK.test(url) ? '<a href="' + url + '">' + label + '</a>' : label))
    .replace(/(\*\*|__)(.+?)\1/g, '<b>$2</b>')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*)[*_](?=[\s).,;:!?]|$)/g, '$1<i>$2</i>')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function tableCells(line: string): string[] {
  return line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => inline(cell));
}

function block(line: string, code: boolean): RenderedBlock | RowBlock | null {
  if (code) {
    return {type: 'text', html: escapeHtml(line)};
  }
  if (!line.trim()) {
    return {type: 'blank'};
  }
  if (/^\s*([-*_]\s*){3,}$/.test(line) || /^\s*\|?\s*:?-{2,}[-:|\s]*$/.test(line)) {
    return null;
  }
  const heading = line.match(/^\s*#{1,6}\s+(.*)$/);
  if (heading) {
    return {type: 'heading', html: '<b>' + inline(heading[1].replace(/\s+#+\s*$/, '')) + '</b>'};
  }
  const task = line.match(/^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/);
  if (task) {
    return {type: 'text', html: (task[1] === ' ' ? OPEN_TASK : DONE_TASK) + inline(task[2])};
  }
  const item = line.match(/^\s*[-*+]\s+(.*)$/);
  if (item) {
    return {type: 'text', html: BULLET + inline(item[1])};
  }
  if (/^\s*\|.*\|\s*$/.test(line)) {
    return {type: 'row', cells: tableCells(line)};
  }
  return {type: 'text', html: inline(line.replace(/^\s*>\s?/, ''))};
}

function tableRow(cells: string[], header: string[]): TextBlock {
  const pairs = cells.map((cell, index) => (header[index] ? '<b>' + header[index] + ':</b> ' + cell : cell));
  return {type: 'text', html: pairs.filter((pair) => pair).join(CELL_SEPARATOR)};
}

function blocks(markdown: string): RenderedBlock[] {
  const result: RenderedBlock[] = [];
  let code = false;
  let header: string[] | null = null;
  String(markdown).replace(/\r\n?/g, '\n').split('\n').forEach((line) => {
    if (/^\s*(```|~~~)/.test(line)) {
      code = !code;
      return;
    }
    const parsed = block(line, code);
    if (!parsed) {
      return;
    }
    if (parsed.type !== 'row') {
      header = null;
      if (parsed.type === 'blank' || parsed.html) {
        result.push(parsed);
      }
      return;
    }
    if (!header) {
      header = parsed.cells;
      return;
    }
    const row = tableRow(parsed.cells, header);
    if (row.html) {
      result.push(row);
    }
  });
  return result;
}

function render(parts: RenderedBlock[]): Rendered {
  const lengths = [0];
  let html = '';
  let previous: string | null = null;
  let pendingBlank = false;
  parts.forEach((part) => {
    if (part.type === 'blank') {
      pendingBlank = previous !== null;
    } else {
      const wide = pendingBlank && previous !== 'heading';
      const lineBreak = wide ? '<br><br>' : '<br>';
      html += (previous === null ? '' : lineBreak) + part.html;
      previous = part.type;
      pendingBlank = false;
    }
    lengths.push(html.length);
  });
  return {html: html, lengths: lengths};
}

export function describe(markdown: string | null | undefined): string {
  if (!markdown) {
    return '';
  }
  const parts = blocks(markdown);
  const rendered = render(parts);
  const html = rendered.html;
  if (html.length <= DESCRIPTION_LIMIT) {
    return html;
  }
  const cuts = parts.map((_part, index) => index + 1)
    .filter((count) => count < parts.length && (count === 1 || parts[count - 1].type === 'text'));
  if (cuts.length === 0 || rendered.lengths[cuts[0]] > DESCRIPTION_LIMIT) {
    const first = cuts.length > 0 ? html.slice(0, rendered.lengths[cuts[0]]) : html;
    const plain = first.replace(/<br>/g, ' ').replace(/<[^>]+>/g, '').slice(0, DESCRIPTION_LIMIT);
    return plain.slice(0, Math.max(plain.lastIndexOf(' '), 1)) + ELLIPSIS;
  }
  let index = cuts.length - 1;
  while (rendered.lengths[cuts[index]] > DESCRIPTION_LIMIT) {
    index--;
  }
  return html.slice(0, rendered.lengths[cuts[index]]) + '<br><br>' + ELLIPSIS;
}

export function isWanted(input: EventInput, preferences: EventPreferences): input is ScheduledInput {
  return !!input.startDate && !(input.resolved && preferences.resolved === 'remove');
}

export function build(input: EventInput, preferences: EventPreferences): CalendarEvent | null {
  if (!isWanted(input, preferences)) {
    return null;
  }
  const done = input.resolved && preferences.resolved === 'mark';
  const estimate = input.estimateMinutes > 0 ? input.estimateMinutes : 0;
  const event: EventDetails = {
    issueId: input.issueId,
    title: (done ? DONE_PREFIX : '') + input.issueId + ' ' + input.summary,
    description: describe(input.description),
    location: input.url,
    done: done,
    confidential: input.confidential === true
  };
  if (input.startHasTime && input.startTimestamp !== null && preferences.timeBlocks && estimate > 0 && estimate <= WORKDAY_MINUTES) {
    return Object.assign(event, {
      allDay: false as const,
      start: new Date(input.startTimestamp).toISOString(),
      end: new Date(input.startTimestamp + estimate * MINUTE).toISOString()
    });
  }
  return Object.assign(event, {
    allDay: true as const,
    startDate: input.startDate,
    endDate: addDays(input.startDate, Math.min(spanDays(input, estimate), MAX_DAYS))
  });
}

export function hash(source: string): string {
  let value = FNV_OFFSET;
  for (let index = 0; index < source.length; index++) {
    value = Math.imul(value ^ source.charCodeAt(index), FNV_PRIME) >>> 0;
  }
  return source.length.toString(HEX) + '-' + value.toString(HEX);
}

export function fingerprint(calendarId: string, event: CalendarEvent): string {
  const parts: unknown[] = [
    calendarId, event.title, event.description, event.location, event.allDay, event.done,
    event.allDay ? event.startDate : event.start, event.allDay ? event.endDate : event.end
  ];
  return hash(JSON.stringify(parts.concat(event.confidential ? ['confidential'] : [])));
}

export function eventId(issueId: string, login: string): string {
  let id = '';
  const source = String(issueId) + '/' + String(login);
  for (let index = 0; index < source.length; index++) {
    id += source.charCodeAt(index).toString(HEX);
  }
  return id.toLowerCase();
}

export function freshEventId(issueId: string, login: string): string {
  return eventId(issueId, login) + Date.now().toString(HEX);
}
