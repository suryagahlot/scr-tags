import { filterRows, type Data, type Row } from '../data.ts';
import { copyButton, digestEl, h } from '../dom.ts';
import type { State } from '../state.ts';

// Sortable columns: [header, sort key or '' for none, what the first click does].
const COLUMNS: [string, string, 'asc' | 'desc'][] = [
  ['Image / tag', 'image', 'asc'],
  ['Type', 'type', 'asc'],
  ['OS build', 'os', 'desc'],
  ['Windows', 'win', 'asc'],
  ['Digest', '', 'asc'],
  ['Updated', 'updated', 'desc'],
];

const byText = new Intl.Collator('en', { numeric: true }).compare;

/** Sort comparators; rows arrive newest first, and Array.sort is stable, so ties stay newest first. */
const COMPARE: Record<string, (a: Row, b: Row) => number> = {
  image: (a, b) => byText(a.image, b.image) || byText(a.t.tag, b.t.tag),
  type: (a, b) => a.t.kind.localeCompare(b.t.kind),
  os: (a, b) => byText(a.t.osBuild, b.t.osBuild),
  win: (a, b) => byText(a.t.targets.join(), b.t.targets.join()),
  updated: (a, b) => a.updated.localeCompare(b.updated),
};

function sortRows(rows: Row[], sort: string): Row[] {
  const key = sort.replace(/^-/, '');
  const compare = COMPARE[key];
  if (!sort || !compare) return rows; // default: newest first, as loaded
  const sign = sort.startsWith('-') ? -1 : 1;
  return [...rows].sort((a, b) => sign * compare(a, b));
}

function sortLabel(sort: string): string {
  const key = sort.replace(/^-/, '') || 'updated';
  const desc = sort ? sort.startsWith('-') : true;
  const name = ({ image: 'image and tag', type: 'type', os: 'OS build', win: 'Windows version' } as Record<string, string>)[key] ?? key;
  return key === 'updated' ? (desc ? 'newest first' : 'oldest first') : `by ${name}${desc ? ', descending' : ''}`;
}
import { changedFlag, empty, kindBadge, paged, provenanceNotes, targetChips, updatedEl, type ViewContext } from './common.ts';

function rowEl({ image, t }: Row, changed: boolean, win: string): HTMLTableRowElement {
  return h(
    'tr',
    {},
    h(
      'td',
      {},
      h('div', { class: 'img-name', text: image }),
      h('div', { class: 'tag-name' }, t.tag, copyButton(t.tag, 'tag'), changed ? changedFlag() : null),
    ),
    h('td', {}, kindBadge(t.kind)),
    h('td', { class: 'build', text: t.osBuild || (t.platforms ? `${t.platforms.length} platforms` : 'n/a') }),
    h('td', {}, targetChips(t.targets, win)),
    h(
      'td',
      {},
      h('span', { class: 'with-copy' }, digestEl(t.digest), copyButton(t.digest, 'digest')),
      ...provenanceNotes(t),
    ),
    h('td', {}, updatedEl(t)),
  );
}

export function renderTags(root: HTMLElement, data: Data, state: State, ctx: ViewContext): string {
  const rows = sortRows(filterRows(data.rows, state.filters), state.sort);
  if (rows.length === 0) {
    root.append(empty('No tags match these filters', 'Try a shorter search or clear a filter.'));
    return 'No tags match.';
  }
  const current = state.sort || '-updated';
  const headerCell = ([label, key, first]: (typeof COLUMNS)[number]) => {
    if (!key) return h('th', { attrs: { scope: 'col' }, text: label });
    const active = current.replace(/^-/, '') === key;
    const desc = current.startsWith('-');
    const next = active ? (desc ? key : `-${key}`) : first === 'desc' ? `-${key}` : key;
    return h(
      'th',
      { attrs: { scope: 'col', 'aria-sort': active ? (desc ? 'descending' : 'ascending') : undefined } },
      h(
        'button',
        {
          class: active ? 'sort-btn active' : 'sort-btn',
          attrs: { type: 'button', 'data-key': `sort-${key}`, title: `Sort by ${label}` },
          on: { click: () => ctx.navigate({ sort: next === '-updated' ? '' : next }) },
        },
        label,
        h('span', { class: 'sort-arrow', attrs: { 'aria-hidden': 'true' }, text: active ? (desc ? '↓' : '↑') : '↕' }),
      ),
    );
  };
  const tbody = h('tbody');
  const table = h(
    'table',
    { class: 'table tags-table' },
    h('caption', { class: 'sr-only', text: `Tags matching the filters, ${sortLabel(state.sort)}. Column headers sort the table.` }),
    h('thead', {}, h('tr', {}, ...COLUMNS.map(headerCell))),
    tbody,
  );
  const pager = paged(rows, 200, tbody, (page) => page.map((r) => rowEl(r, ctx.changed.has(`${r.image}:${r.t.tag}`), state.filters.win)), `tags · ${sortLabel(state.sort)}`);
  root.append(h('h2', { class: 'sr-only', text: 'Tags' }), h('div', { class: 'card table-wrap tags-wrap', attrs: { tabindex: 0, role: 'region', 'aria-label': 'Tags' } }, table), pager);
  return rows.length === 1 ? "1 tag matches." : `${rows.length.toLocaleString()} tags match.`;
}
