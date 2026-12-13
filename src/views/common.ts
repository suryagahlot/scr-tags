import type { EventRow } from '../data.ts';
import { copyButton, digestEl, externalLink, h, icon } from '../dom.ts';
import type { TagRecord, TagState } from '../shared/schema.ts';
import { fullText, timeEl, timeText, timeTitle } from '../time.ts';

export interface ViewContext {
  /** Updates the state (and URL) and re-renders. */
  navigate(change: { month?: string; day?: string; view?: 'feed'; sort?: string }): void;
  /** "image:tag" keys whose digest or OS build changed since the page was opened. */
  changed: Set<string>;
  /** Events detected after this ISO time arrived while the page was open. */
  newSince: string;
}

export function kindBadge(kind: 'moving' | 'fixed'): HTMLElement {
  return h('span', { class: `badge badge-${kind}`, text: kind === 'moving' ? 'Moving' : 'Fixed' });
}

/** Windows targets as chips; with a Windows filter set, only that target is shown. */
export function targetChips(targets: string[], win = ''): Node {
  const shown = win && targets.includes(win) ? [win] : targets;
  if (shown.length === 0) return h('span', { class: 'muted', text: 'n/a' });
  return h('span', { class: 'chips' }, ...shown.map((x) => h('span', { class: 'chip', text: x })));
}

/** Says when recorded history begins: updates before then appear in Tags but not as changes. */
export function historyNote(events: EventRow[]): string {
  const start = events.at(-1)?.ev.detectedAt; // events are newest first
  return start ? `Moving tag changes are recorded from ${fullText(start)}; earlier builds show in Tags and Calendar.` : '';
}

/** Where a tag's times come from: the registry, unless it didn't list the tag. */
export function timesOrigin(t: TagRecord): 'registry' | 'source' {
  return t.sourceTimes ? 'source' : 'registry';
}

export function updatedEl(t: TagRecord): HTMLElement {
  return timeEl(t.updated, timesOrigin(t));
}

/** Sitecore's published tag list, the source this app compares the registry against. */
export const TAG_LIST_URL = 'https://github.com/Sitecore/docker-images/blob/master/tags/sitecore-tags.json';

function tagListNote(text: string, title: string): HTMLElement {
  return externalLink(TAG_LIST_URL, text, { class: 'note', title });
}

// A tag the registry has but the tag list doesn't is "not in tag list yet" only while it's new;
// older ones (some go back years) were simply never listed.
const RECENT_MS = 30 * 24 * 60 * 60 * 1000;

/** Small, quiet notes about where a tag's values come from; the full explanation is on hover. */
export function provenanceNotes(t: TagRecord): (HTMLElement | null)[] {
  return [
    t.inSource === false
      ? Date.now() - Date.parse(t.created) < RECENT_MS
        ? tagListNote('Not in tag list yet', "This tag is on the registry but not yet in Sitecore's published tag list (sitecore-tags.json).")
        : tagListNote('Not in tag list', "This tag is on the registry but not in Sitecore's published tag list (sitecore-tags.json).")
      : null,
    t.sourceDigest
      ? tagListNote('Ahead of tag list', "The registry has a newer image for this tag than Sitecore's published tag list (sitecore-tags.json). Shown here: the registry's value.")
      : null,
    t.verified === false ? h('span', { class: 'note note-warn', text: 'Not verified in registry' }) : null,
    t.sourceTimes
      ? tagListNote('Times from tag list', "The registry didn't list this tag on the last check, so its times come from Sitecore's published tag list (sitecore-tags.json).")
      : null,
  ];
}

export function changedFlag(): HTMLElement {
  return h('span', { class: 'flag flag-changed', text: 'CHANGED' });
}

/** "before → after" with red/green values and a screen-reader friendly "changed to". */
export function change(before: Node | string, after: Node | string): HTMLElement {
  return h(
    'span',
    { class: 'change' },
    h('span', { class: 'old' }, before),
    icon('arrow', 12),
    h('span', { class: 'sr-only', text: ' changed to ' }),
    h('span', { class: 'new' }, after),
  );
}

function osRow(before: TagState | null, after: TagState): Node {
  if (!before) return h('span', { class: 'build', text: after.osBuild || 'n/a' });
  if (before.osBuild === after.osBuild) return h('span', { class: 'muted', text: `${after.osBuild || 'n/a'} (unchanged)` });
  return change(before.osBuild || 'n/a', after.osBuild || 'n/a');
}

function digestRow(before: TagState | null, after: TagState): Node {
  if (before && before.digest === after.digest) return h('span', { class: 'muted', text: 'unchanged' });
  return before ? change(digestEl(before.digest), digestEl(after.digest)) : digestEl(after.digest);
}

/** Position of each event among same-tag events on the same local day ("2 of 3 today"). */
export function sameDayIndex(events: EventRow[]): Map<EventRow, { nth: number; total: number }> {
  const groups = new Map<string, EventRow[]>();
  for (const e of events) {
    const key = `${e.day}|${e.ev.image}:${e.ev.tag}`;
    const list = groups.get(key);
    if (list) list.push(e);
    else groups.set(key, [e]);
  }
  const result = new Map<EventRow, { nth: number; total: number }>();
  for (const list of groups.values()) {
    const ordered = [...list].sort((a, b) => a.ms - b.ms);
    ordered.forEach((e, i) => result.set(e, { nth: i + 1, total: ordered.length }));
  }
  return result;
}

function ordinal(n: number): string {
  return n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;
}

/** A change card. withTime: false when a heading above already gives the time (What's new groups by check). */
export function eventCard(e: EventRow, isNew: boolean, sameDay?: { nth: number; total: number }, withTime = true): HTMLLIElement {
  const { ev } = e;
  return h(
    'li',
    { class: isNew ? 'card event is-new' : 'card event' },
    withTime ? h(
      'div',
      { class: 'event-time' },
      isNew ? h('div', { class: 'new', text: 'New' }) : null,
      h('time', { attrs: { datetime: ev.detectedAt, title: timeTitle(ev.detectedAt, 'detected') }, text: timeText(ev.detectedAt) }),
    ) : null,
    h(
      'div',
      { class: 'event-body' },
      h(
        'div',
        { class: 'event-title' },
        h('span', { class: 'tag-name', text: `${ev.image}:${ev.tag}` }),
        copyButton(`${ev.image}:${ev.tag}`, 'image and tag'),
        ev.before === null ? h('span', { class: 'flag flag-new', text: 'NEW TAG' }) : null,
        !withTime && isNew ? h('span', { class: 'flag flag-changed', text: 'NEW' }) : null,
        sameDay && sameDay.total > 1 ? h('span', { class: 'muted', text: `${ordinal(sameDay.nth)} of ${sameDay.total} updates that day` }) : null,
      ),
      h(
        'dl',
        { class: 'facts' },
        h('dt', { text: 'OS build' }),
        h('dd', {}, osRow(ev.before, ev.after)),
        h('dt', { text: 'Digest' }),
        h('dd', {}, digestRow(ev.before, ev.after)),
        h('dt', { text: 'Tag list' }),
        h('dd', { class: 'muted' }, 'says updated ', h('time', { attrs: { datetime: ev.sourceUpdated, title: timeTitle(ev.sourceUpdated) }, text: fullText(ev.sourceUpdated) })),
      ),
    ),
  );
}

export function empty(title: string, text: string): HTMLElement {
  return h('div', { class: 'empty' }, h('strong', { text: title }), text);
}

/** Appends items to `list` a page at a time; returns the count line and "Show more" button. */
export function paged<T>(
  items: T[],
  pageSize: number,
  list: HTMLElement,
  renderItems: (items: T[]) => Node[],
  noun: string,
): HTMLElement {
  let shown = 0;
  const status = h('p', { class: 'count-line' });
  const more = h('button', { class: 'btn', attrs: { type: 'button', 'data-key': `more-${noun}` } });
  const showPage = () => {
    const page = items.slice(shown, shown + pageSize);
    list.append(...renderItems(page));
    shown += page.length;
    status.textContent = `Showing ${shown.toLocaleString()} of ${items.length.toLocaleString()} ${noun}`;
    more.textContent = `Show ${Math.min(pageSize, items.length - shown).toLocaleString()} more`;
    more.hidden = shown >= items.length;
  };
  more.addEventListener('click', showPage);
  showPage();
  return h('div', { class: 'pager' }, status, more);
}
