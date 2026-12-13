import { filterEvents, filterPublished, type Data, type EventRow, type Row } from '../data.ts';
import { copyButton, h } from '../dom.ts';
import { filtersQuery, type State } from '../state.ts';
import { dayKey, getZone, pad, timeText, timeTitle } from '../time.ts';
import { eventCard, historyNote, paged, sameDayIndex, timesOrigin, type ViewContext } from './common.ts';

// The calendar counts new fixed tags by the day Sitecore published them: each fixed tag is
// a new build, and its publish date goes back to the start of Sitecore's tag list. Moving-tag
// changes (before -> after) are listed with the day too, from when this app started recording.

// Gregorian everywhere, so the heading, the pickers and the YYYY-MM URL always agree, whatever the
// locale's default calendar (Thai Buddhist years, Persian months, ...).
const monthName = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', calendar: 'gregory' });
const dayName = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', calendar: 'gregory' });
const weekdayShort = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const weekdayLong = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const byName = new Intl.Collator('en', { numeric: true }).compare;
const monthOnly = new Intl.DateTimeFormat(undefined, { month: 'long', calendar: 'gregory' });
const MONTHS = Array.from({ length: 12 }, (_, i) => monthOnly.format(new Date(2024, i, 1)));

// The first year with a published tag, for the year picker. Unfiltered, so the range
// doesn't shrink as filters change; recomputed only when the data (or time zone) changes.
let firstYear: { data: Data; zone: string; year: number } | null = null;

function earliestYear(data: Data): number {
  if (firstYear?.data === data && firstYear.zone === getZone()) return firstYear.year;
  let earliest = '';
  for (const r of data.rows) if (r.published && (!earliest || r.published < earliest)) earliest = r.published;
  const year = earliest ? Number(earliest.slice(0, 4)) : new Date().getFullYear();
  firstYear = { data, zone: getZone(), year };
  return year;
}

// Month and year pickers, built like the filter chips' menus. They're recreated on every render,
// so outside-click and Escape closing is wired here, not by main.ts's wirePopovers().
let popoversWired = false;

function openPickers(): HTMLDetailsElement[] {
  return [...document.querySelectorAll<HTMLDetailsElement>('.cal-controls details.pop[open]')];
}

function wirePickers(): void {
  if (popoversWired) return;
  popoversWired = true;
  document.addEventListener('click', (e) => {
    const path = e.composedPath();
    for (const d of openPickers()) if (!path.includes(d)) d.open = false;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    for (const d of openPickers()) {
      d.open = false;
      d.querySelector('summary')?.focus();
    }
  });
}

function picker(label: string, key: string, options: [string, string][], value: string, onPick: (value: string) => void, columns = 1): HTMLDetailsElement {
  wirePickers();
  const current = options.find(([v]) => v === value)?.[1] ?? value;
  const summary = h('summary', { class: 'chip-btn', attrs: { 'aria-label': `${label}: ${current}`, 'data-key': key }, text: current });
  const list = h(
    'div',
    { class: `menu-list${columns > 1 ? ' menu-cols' : ''}`, attrs: { role: 'group', 'aria-label': label } },
    ...options.map(([v, text]) =>
      h('button', { class: 'menu-item', attrs: { type: 'button', 'aria-pressed': String(v === value), 'data-value': v }, text }),
    ),
  );
  const panel = h('div', { class: 'pop-panel menu cal-menu' }, list);
  const details = h('details', { class: 'pop' }, summary, panel);
  const items = () => [...list.querySelectorAll<HTMLButtonElement>('button')];

  summary.addEventListener('click', (e) => {
    e.preventDefault();
    const open = !details.open;
    for (const d of openPickers()) d.open = false;
    details.open = open;
    if (!open) return;
    // Keep the panel on screen: flip to the chip's right edge, or on narrow screens, where that
    // would push it off the left edge, shift it just enough.
    panel.classList.remove('flip');
    panel.style.removeProperty('left');
    const width = document.documentElement.clientWidth;
    const box = panel.getBoundingClientRect();
    if (box.right > width - 8) {
      const chip = summary.getBoundingClientRect();
      if (chip.right - box.width >= 8) panel.classList.add('flip');
      else panel.style.left = `${Math.max(8, width - 8 - box.width) - box.left}px`;
    }
    const selected = items().find((b) => b.getAttribute('aria-pressed') === 'true') ?? items()[0];
    selected?.scrollIntoView({ block: 'nearest' });
    selected?.focus();
  });

  list.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    details.open = false;
    summary.focus(); // the re-render restores focus to the new summary through data-key
    if (b.dataset.value !== value) onPick(b.dataset.value ?? '');
  });

  // Modified keys pass through (Alt+Left is browser Back).
  panel.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const all = items();
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    const step = { ArrowDown: columns, ArrowUp: -columns, ArrowRight: 1, ArrowLeft: -1 }[e.key];
    let next = -1;
    if (step !== undefined) {
      next = i + step;
      if (Math.abs(step) > 1 && (next < 0 || next >= all.length)) next = i;
      next = Math.min(all.length - 1, Math.max(0, next));
    } else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = all.length - 1;
    else return;
    e.preventDefault();
    all[next]?.focus();
  });

  return details;
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

function level(count: number, max: number): number {
  return count === 0 ? 0 : Math.max(1, Math.ceil((count / max) * 3));
}

function plural(n: number, word: string): string {
  return `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
}

function groupByDay<T>(items: T[], dayOf: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const day = dayOf(item);
    const list = map.get(day);
    if (list) list.push(item);
    else map.set(day, [item]);
  }
  return map;
}

interface Grouped {
  published: Map<string, Row[]>;
  events: Map<string, EventRow[]>;
  latest: string; // newest day with a publish or change
}

// Filtering ~28k tags is the costly part, so it runs once per data + filter combination;
// moving between months and days reuses the result.
let cache: { data: Data; key: string; grouped: Grouped } | null = null;

function grouped(data: Data, state: State): Grouped {
  const key = `${getZone()}|${filtersQuery(state.filters)}`; // days depend on the time zone choice
  if (cache?.data === data && cache.key === key) return cache.grouped;
  const rows = filterPublished(data.rows, state.filters);
  const events = filterEvents(data.events, state.filters);
  let latest = events[0]?.day ?? '';
  for (const r of rows) if (r.published > latest) latest = r.published;
  const result = { published: groupByDay(rows, (r) => r.published), events: groupByDay(events, (e) => e.day), latest };
  cache = { data, key, grouped: result };
  return result;
}

/** One entry per image, in the order they were published that day, each tag with its time. */
function publishedList(rows: Row[]): HTMLElement {
  const byTime = [...rows].sort((a, b) => (a.t.created < b.t.created ? -1 : a.t.created > b.t.created ? 1 : byName(a.t.tag, b.t.tag)));
  const byImage = groupByDay(byTime, (r) => r.image);
  const images = [...byImage.keys()]; // Map keeps first-seen order: earliest publish first
  const list = h('ul', { class: 'pub-list' });
  const pager = paged(
    images,
    40,
    list,
    (page) =>
      page.map((image) =>
        h(
          'li',
          {},
          h('div', { class: 'img-name', text: image }),
          ...(byImage.get(image) ?? []).map((r) =>
            h(
              'div',
              { class: 'pub-tag' },
              h('span', { class: 'with-copy' }, h('span', { class: 'tag-name', text: r.t.tag }), copyButton(r.t.tag, 'tag')),
              h('time', {
                class: 'muted',
                attrs: { datetime: r.t.created, title: timeTitle(r.t.created, `${timesOrigin(r.t)} time`) },
                text: timeText(r.t.created),
              }),
            ),
          ),
        ),
      ),
    'images',
  );
  return h('div', {}, list, pager);
}

export function renderCalendar(root: HTMLElement, data: Data, state: State, ctx: ViewContext): string {
  const { published, events, latest } = grouped(data, state);
  const today = dayKey(Date.now());
  const month = state.month || (latest || today).slice(0, 7);
  const [year, mon] = month.split('-').map(Number) as [number, number];
  const first = new Date(year, mon - 1, 1);
  const daysInMonth = new Date(year, mon, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // weeks start on Monday
  let max = 1;
  let monthTotal = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const n = published.get(`${month}-${pad(d)}`)?.length ?? 0;
    max = Math.max(max, n);
    monthTotal += n;
  }

  const go = (m: string) => () => ctx.navigate({ month: m, day: '' });
  const lastYear = Math.max(Number(today.slice(0, 4)), year);
  const startYear = Math.min(earliestYear(data), year);
  const years: [string, string][] = [];
  for (let y = lastYear; y >= startYear; y--) years.push([String(y), String(y)]);
  const head = h(
    'div',
    { class: 'cal-head' },
    h('h2', { attrs: { id: 'cal-title' } }, monthName.format(first), h('span', { text: ` · ${plural(monthTotal, 'new fixed tag')}` })),
    h(
      'div',
      { class: 'cal-controls' },
      picker('Month', 'cal-month', MONTHS.map((name, i) => [pad(i + 1), name]), pad(mon), (m) => go(`${year}-${m}`)(), 3),
      picker('Year', 'cal-year', years, String(year), (y) => go(`${y}-${pad(mon)}`)()),
      h('button', { class: 'btn cal-nav', text: '‹', attrs: { type: 'button', 'aria-label': 'Previous month', 'data-key': 'cal-prev' }, on: { click: go(shiftMonth(month, -1)) } }),
      h('button', { class: 'btn', text: 'Today', attrs: { type: 'button', 'data-key': 'cal-today' }, on: { click: go(today.slice(0, 7)) } }),
      h('button', { class: 'btn cal-nav', text: '›', attrs: { type: 'button', 'aria-label': 'Next month', 'data-key': 'cal-next' }, on: { click: go(shiftMonth(month, 1)) } }),
    ),
  );

  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i)); // 2024-01-01 is a Monday
  const tbody = h('tbody');
  let tr = h('tr');
  for (let i = 0; i < lead; i++) tr.append(h('td', { class: 'pad' }));
  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${month}-${pad(d)}`;
    const count = published.get(key)?.length ?? 0;
    const changes = events.get(key)?.length ?? 0;
    const isToday = key === today;
    const classes = ['day', `l${level(count, max)}`, isToday ? 'today' : ''].filter(Boolean).join(' ');
    const cell = h('td', { class: classes });
    const num = isToday ? `${d} · Today` : String(d);
    if (count > 0 || changes > 0) {
      const parts = [plural(count, 'new fixed tag'), changes ? plural(changes, 'recorded change') : ''].filter(Boolean).join(', ');
      cell.append(
        h(
          'button',
          {
            attrs: {
              type: 'button',
              'aria-label': `${dayName.format(new Date(year, mon - 1, d))}${isToday ? ' (today)' : ''}: ${parts}`,
              'aria-pressed': String(state.day === key),
              'data-key': `day-${key}`,
            },
            on: { click: () => ctx.navigate({ month, day: state.day === key ? '' : key }) },
          },
          h('span', { class: 'num', text: num }),
          count ? h('strong', { text: count.toLocaleString() }) : null,
        ),
      );
    } else {
      cell.append(h('span', { class: 'num' }, num, h('span', { class: 'sr-only', text: ': no new tags' })));
    }
    tr.append(cell);
    if ((lead + d) % 7 === 0) {
      tbody.append(tr);
      tr = h('tr');
    }
  }
  if (tr.childElementCount) {
    while (tr.childElementCount < 7) tr.append(h('td', { class: 'pad' }));
    tbody.append(tr);
  }

  const calendar = h(
    'section',
    { class: 'card cal', attrs: { 'aria-labelledby': 'cal-title' } },
    head,
    h(
      'table',
      { class: 'cal-grid' },
      h('thead', {}, h('tr', {}, ...weekdays.map((d) => h('th', { attrs: { scope: 'col', abbr: weekdayLong.format(d) }, text: weekdayShort.format(d) })))),
      tbody,
    ),
    h(
      'div',
      { class: 'legend' },
      'Fewer',
      h('span', { class: 'l1' }),
      h('span', { class: 'l2' }),
      h('span', { class: 'l3' }),
      `More · new fixed tags per day, by the day Sitecore published them, ${getZone() === 'utc' ? 'in UTC' : 'in your local time'}`,
    ),
  );

  const panel = h('section', { class: 'day-panel', attrs: { 'aria-labelledby': 'day-title' } });
  if (state.day) {
    const dayRows = published.get(state.day) ?? [];
    const dayEvents = [...(events.get(state.day) ?? [])].reverse(); // oldest first within the day
    const [dy, dm, dd] = state.day.split('-').map(Number) as [number, number, number];
    const positions = sameDayIndex(dayEvents);
    panel.append(
      h('h2', { attrs: { id: 'day-title' } }, dayName.format(new Date(dy, dm - 1, dd)), h('span', { text: ` · ${plural(dayRows.length, 'new fixed tag')}` })),
      dayRows.length ? publishedList(dayRows) : h('p', { class: 'muted', text: 'No new fixed tags match on this day.' }),
    );
    if (dayEvents.length) {
      panel.append(
        h('h3', { text: `Moving tag changes · ${dayEvents.length.toLocaleString()}` }),
        h('p', { class: 'hint', text: 'Each change listed separately, oldest first.' }),
        h('ol', { class: 'events' }, ...dayEvents.map((e) => eventCard(e, e.ev.detectedAt > ctx.newSince, positions.get(e)))),
      );
    } else {
      panel.append(h('p', { class: 'hint', text: historyNote(data.events) }));
    }
  } else {
    panel.append(
      h('h2', { attrs: { id: 'day-title' }, text: 'Pick a day' }),
      h('p', { class: 'muted', text: 'Select a highlighted day to see the fixed tags published on it and any moving tag changes.' }),
      h('p', { class: 'hint', text: historyNote(data.events) }),
    );
  }

  root.append(h('div', { class: 'cal-layout' }, calendar, panel));
  return `${plural(monthTotal, 'new fixed tag')} in ${monthName.format(first)}.`;
}
