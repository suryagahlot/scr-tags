// Date-range picker for the "Updated" filter, replacing the browser's own date input.
// Values are days (YYYY-MM-DD) in the chosen time zone, kept in two hidden form fields.
//
// Picking: the first click sets "From" (and clears "To"); the next click on a later day
// sets "To" (an earlier day restarts the range). Quick choices fill both ends at once.

import { h } from './dom.ts';
import { dayKey, getZone, pad } from './time.ts';

// Gregorian, like the Calendar view, so the month heading matches the day grid in every locale.
const monthName = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', calendar: 'gregory' });
const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', calendar: 'gregory' });
const shortLabel = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', calendar: 'gregory' });
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

const toDate = (day: string) => new Date(`${day}T00:00`);
// Calendar arithmetic on "YYYY-MM-DD" strings, independent of any time zone.
const addDays = (day: string, n: number) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

export function datepicker(details: HTMLDetailsElement, panel: HTMLElement, from: HTMLInputElement, to: HTMLInputElement): void {
  let month = ''; // YYYY-MM shown in the grid
  let focusDay = '';

  const set = (f: string, t: string) => {
    from.value = f;
    to.value = t;
    from.dispatchEvent(new Event('input', { bubbles: true }));
    paint();
  };

  const pick = (day: string) => {
    focusDay = day;
    if (!from.value || to.value || day < from.value) set(day, '');
    else set(from.value, day);
  };

  const shiftMonth = (n: number) => {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const d = new Date(y, m - 1 + n, 1);
    month = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    paint();
  };

  const today = () => dayKey(Date.now());
  const presets: [string, () => [string, string]][] = [
    ['Today', () => [today(), today()]],
    ['Last 7 days', () => [addDays(today(), -6), today()]],
    ['Last 30 days', () => [addDays(today(), -29), today()]],
    ['This month', () => [`${today().slice(0, 8)}01`, today()]],
  ];

  const endBox = (label: string, value: string, active: boolean) =>
    h(
      'div',
      { class: `dp-end${active ? ' active' : ''}` },
      h('span', { class: 'dp-end-label', text: label }),
      h('span', { class: 'dp-end-value', text: value ? shortLabel.format(toDate(value)) : 'Any' }),
    );

  function paint(): void {
    const f = from.value;
    const t = to.value;
    const [y, m] = month.split('-').map(Number) as [number, number];
    const first = new Date(y, m - 1, 1);
    const lead = (first.getDay() + 6) % 7; // Monday first
    const days = new Date(y, m, 0).getDate();
    const now = today();
    // One day in the grid is reachable with Tab; arrows move from there.
    const target = [focusDay, f, now].find((d) => d.startsWith(month)) ?? `${month}-01`;

    const cells: Node[] = WEEKDAYS.map((w) => h('span', { class: 'dp-wd', attrs: { 'aria-hidden': 'true' }, text: w }));
    for (let i = 0; i < lead; i++) cells.push(h('span'));
    for (let d = 1; d <= days; d++) {
      const day = `${month}-${pad(d)}`;
      const isEnd = day === f || day === t;
      const inRange = Boolean(f && t && day > f && day < t);
      const cls = ['dp-day', isEnd ? 'end' : '', inRange ? 'in' : '', day === f && t && t !== f ? 'start' : '', day === t && f !== t ? 'stop' : '', day === now ? 'today' : '']
        .filter(Boolean)
        .join(' ');
      cells.push(
        h('button', {
          class: cls,
          text: String(d),
          attrs: {
            type: 'button',
            'data-day': day,
            'aria-pressed': String(isEnd || inRange),
            'aria-label': dayLabel.format(toDate(day)),
            tabindex: day === target ? '0' : '-1',
          },
        }),
      );
    }

    panel.replaceChildren(
      h(
        'div',
        { class: 'dp-presets' },
        ...presets.map(([label, range]) => {
          const [pf, pt] = range();
          return h('button', {
            class: 'dp-preset',
            text: label,
            attrs: { type: 'button', 'aria-pressed': String(f === pf && t === pt) },
            on: { click: () => set(pf, pt) },
          });
        }),
      ),
      h('div', { class: 'dp-ends' }, endBox('From', f, !f || !t), endBox('To', t, Boolean(f && !t))),
      h(
        'div',
        { class: 'dp-head' },
        h('button', { class: 'dp-nav', text: '‹', attrs: { type: 'button', 'aria-label': 'Previous month' }, on: { click: () => shiftMonth(-1) } }),
        h('p', { class: 'dp-month', text: monthName.format(first), attrs: { 'aria-live': 'polite' } }),
        h('button', { class: 'dp-nav', text: '›', attrs: { type: 'button', 'aria-label': 'Next month' }, on: { click: () => shiftMonth(1) } }),
      ),
      h('div', { class: 'dp-grid' }, ...cells),
      h(
        'div',
        { class: 'dp-foot' },
        h('button', { class: 'link-btn', text: 'Clear dates', attrs: { type: 'button' }, on: { click: () => set('', '') } }),
        h('span', { class: 'hint', text: getZone() === 'utc' ? 'Dates in UTC' : 'Your local dates' }),
      ),
    );
  }

  panel.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.dp-day');
    if (!b?.dataset.day) return;
    pick(b.dataset.day);
    panel.querySelector<HTMLButtonElement>(`[data-day="${b.dataset.day}"]`)?.focus();
  });

  // Arrow keys move between days (crossing into the next or previous month).
  panel.addEventListener('keydown', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.dp-day');
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!b?.dataset.day || step === undefined) return;
    e.preventDefault();
    focusDay = addDays(b.dataset.day, step);
    if (!focusDay.startsWith(month)) month = focusDay.slice(0, 7);
    paint();
    panel.querySelector<HTMLButtonElement>(`[data-day="${focusDay}"]`)?.focus();
  });

  details.addEventListener('toggle', () => {
    if (!details.open) return;
    month = (to.value || from.value || today()).slice(0, 7);
    focusDay = '';
    paint();
    (panel.querySelector<HTMLButtonElement>('.dp-day[tabindex="0"]') ?? panel.querySelector<HTMLButtonElement>('.dp-preset'))?.focus();
  });
}
