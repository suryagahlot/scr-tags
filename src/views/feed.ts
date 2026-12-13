import { filterEvents, type Data } from '../data.ts';
import { h } from '../dom.ts';
import type { State } from '../state.ts';
import { dayKey, timeText, timeTitle } from '../time.ts';
import { empty, eventCard, historyNote, paged, sameDayIndex, type ViewContext } from './common.ts';

const dayName = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

function dayHeading(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const date = new Date(y, m - 1, d);
  const today = dayKey(Date.now());
  const yesterday = dayKey(Date.now() - 86_400_000);
  const prefix = day === today ? 'Today · ' : day === yesterday ? 'Yesterday · ' : '';
  return prefix + dayName.format(date);
}

export function renderFeed(root: HTMLElement, data: Data, state: State, ctx: ViewContext): string {
  const events = filterEvents(data.events, state.filters);
  if (events.length === 0) {
    root.append(
      data.events.length
        ? empty('No changes match these filters', `Try clearing a filter. ${historyNote(data.events)}`)
        : empty('No changes recorded yet', 'History starts with the first scheduled data update after launch. Digest and OS build changes of moving tags will appear here.'),
    );
    return 'No changes match.';
  }
  const positions = sameDayIndex(events);
  // Each data check that found changes is one group: its time is shown once, above its cards.
  const perCheck = new Map<string, number>();
  for (const e of events) perCheck.set(e.ev.detectedAt, (perCheck.get(e.ev.detectedAt) ?? 0) + 1);
  const list = h('div', { class: 'feed' });
  // A heading per day, then per check. A page that continues the previous page's check
  // appends to its existing list instead of repeating the headings.
  function renderPage(page: typeof events): Node[] {
    const out: Node[] = [];
    let current = list.lastElementChild instanceof HTMLOListElement ? list.lastElementChild : null;
    let day = current?.dataset.day ?? '';
    let check = current?.dataset.check ?? '';
    for (const e of page) {
      if (!current || e.day !== day || e.ev.detectedAt !== check) {
        if (e.day !== day) out.push(h('h2', { class: 'feed-day', text: dayHeading(e.day) }));
        day = e.day;
        check = e.ev.detectedAt;
        const n = perCheck.get(check) ?? 0;
        out.push(
          h(
            'h3',
            { class: 'feed-check' },
            h('time', { attrs: { datetime: check, title: timeTitle(check, 'detected') }, text: timeText(check) }),
            h('span', { class: 'muted', text: ` · ${n === 1 ? '1 tag changed' : `${n.toLocaleString()} tags changed`}` }),
          ),
        );
        current = h('ol', { class: 'events', attrs: { 'data-day': day, 'data-check': check } });
        out.push(current);
      }
      current.append(eventCard(e, e.ev.detectedAt > ctx.newSince, positions.get(e), false));
    }
    return out;
  }
  root.append(list, paged(events, 100, list, renderPage, 'changes · newest first'));
  return events.length === 1 ? "1 change matches." : `${events.length.toLocaleString()} changes match.`;
}
