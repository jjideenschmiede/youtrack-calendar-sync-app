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
const OPEN_TASK = '\u23F3 ';
const DONE_TASK = '\u2705 ';
const BULLET = '\u2022 ';
const CELL_SEPARATOR = ' \u00B7 ';
const FNV_OFFSET = 2166136261;
const FNV_PRIME = 16777619;

function utcDate(timestamp) {
  return new Date(timestamp).toISOString().slice(0, DATE_LENGTH);
}

function addDays(date, days) {
  return utcDate(new Date(date + 'T00:00:00Z').getTime() + days * DAY);
}

function daysBetween(fromDate, toDate) {
  return Math.round((new Date(toDate + 'T00:00:00Z').getTime() - new Date(fromDate + 'T00:00:00Z').getTime()) / DAY);
}

function spanDays(input, estimate) {
  if (input.endDate && input.endDate >= input.startDate) {
    return daysBetween(input.startDate, input.endDate) + 1;
  }
  return estimate > WORKDAY_MINUTES ? Math.ceil(estimate / WORKDAY_MINUTES) : 1;
}

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(text) {
  return escapeHtml(text.replace(/<[^>]+>/g, ''))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (match, label, url) => (SAFE_LINK.test(url) ? '<a href="' + url + '">' + label + '</a>' : label))
    .replace(/(\*\*|__)(.+?)\1/g, '<b>$2</b>')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*)[*_](?=[\s).,;:!?]|$)/g, '$1<i>$2</i>')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function tableCells(line) {
  return line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => inline(cell));
}

function block(line, code) {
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

function tableRow(cells, header) {
  if (!header) {
    return {type: 'header', cells: cells};
  }
  const pairs = cells.map((cell, index) => (header[index] ? '<b>' + header[index] + ':</b> ' + cell : cell));
  return {type: 'text', html: pairs.filter((pair) => pair).join(CELL_SEPARATOR)};
}

function blocks(markdown) {
  const result = [];
  let code = false;
  let header = null;
  String(markdown).replace(/\r\n?/g, '\n').split('\n').forEach((line) => {
    if (/^\s*(```|~~~)/.test(line)) {
      code = !code;
      return;
    }
    let parsed = block(line, code);
    if (parsed && parsed.type === 'row') {
      parsed = tableRow(parsed.cells, header);
      header = header || parsed.cells;
    } else if (parsed) {
      header = null;
    }
    if (parsed && (parsed.type === 'blank' || parsed.html)) {
      result.push(parsed);
    }
  });
  return result;
}

function render(parts) {
  let html = '';
  let previous = null;
  let pendingBlank = false;
  parts.forEach((part) => {
    if (part.type === 'blank') {
      pendingBlank = previous !== null;
      return;
    }
    const wide = pendingBlank && previous !== 'heading';
    const lineBreak = wide ? '<br><br>' : '<br>';
    html += (previous === null ? '' : lineBreak) + part.html;
    previous = part.type;
    pendingBlank = false;
  });
  return html;
}

function describe(markdown) {
  if (!markdown) {
    return '';
  }
  const parts = blocks(markdown);
  const html = render(parts);
  if (html.length <= DESCRIPTION_LIMIT) {
    return html;
  }
  const cuts = parts.map((part, index) => index + 1)
    .filter((count) => count < parts.length && (count === 1 || parts[count - 1].type === 'text'));
  let shortened = cuts.length > 0 ? render(parts.slice(0, cuts[0])) : html;
  let low = 1;
  let high = cuts.length - 1;
  while (low <= high && shortened.length <= DESCRIPTION_LIMIT) {
    const middle = Math.floor((low + high) / 2);
    const candidate = render(parts.slice(0, cuts[middle]));
    if (candidate.length <= DESCRIPTION_LIMIT) {
      shortened = candidate;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  if (shortened.length > DESCRIPTION_LIMIT) {
    const plain = shortened.replace(/<br>/g, ' ').replace(/<[^>]+>/g, '').slice(0, DESCRIPTION_LIMIT);
    return plain.slice(0, Math.max(plain.lastIndexOf(' '), 1)) + ELLIPSIS;
  }
  return shortened + '<br><br>' + ELLIPSIS;
}

function isWanted(input, preferences) {
  return !!input.startDate && !(input.resolved && preferences.resolved === 'remove');
}

function build(input, preferences) {
  if (!isWanted(input, preferences)) {
    return null;
  }
  const done = input.resolved && preferences.resolved === 'mark';
  const estimate = input.estimateMinutes > 0 ? input.estimateMinutes : 0;
  const event = {
    issueId: input.issueId,
    title: (done ? DONE_PREFIX : '') + input.issueId + ' ' + input.summary,
    description: describe(input.description),
    location: input.url,
    done: done,
    confidential: input.confidential === true
  };
  if (input.startHasTime && preferences.timeBlocks && estimate > 0 && estimate <= WORKDAY_MINUTES) {
    return Object.assign(event, {
      allDay: false,
      start: new Date(input.startTimestamp).toISOString(),
      end: new Date(input.startTimestamp + estimate * MINUTE).toISOString()
    });
  }
  return Object.assign(event, {
    allDay: true,
    startDate: input.startDate,
    endDate: addDays(input.startDate, Math.min(spanDays(input, estimate), MAX_DAYS))
  });
}

function hash(source) {
  let value = FNV_OFFSET;
  for (let index = 0; index < source.length; index++) {
    value = Math.imul(value ^ source.charCodeAt(index), FNV_PRIME) >>> 0;
  }
  return source.length.toString(HEX) + '-' + value.toString(HEX);
}

function fingerprint(calendarId, event) {
  return hash(JSON.stringify([
    calendarId, event.title, event.description, event.location, event.allDay, event.done,
    event.start || event.startDate, event.end || event.endDate
  ].concat(event.confidential ? ['confidential'] : [])));
}

function eventId(issueId, login) {
  let id = '';
  const source = String(issueId) + '/' + String(login);
  for (let index = 0; index < source.length; index++) {
    id += source.charCodeAt(index).toString(HEX);
  }
  return id.toLowerCase();
}

function freshEventId(issueId, login) {
  return eventId(issueId, login) + Date.now().toString(HEX);
}

exports.utcDate = utcDate;
exports.describe = describe;
exports.isWanted = isWanted;
exports.build = build;
exports.hash = hash;
exports.fingerprint = fingerprint;
exports.eventId = eventId;
exports.freshEventId = freshEventId;
