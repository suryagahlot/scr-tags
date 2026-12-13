// Filter and view state, kept in the URL query string.

export const VIEWS = ['tags', 'products', 'calendar', 'feed'] as const;
export type View = (typeof VIEWS)[number];

export interface Filters {
  q: string; // image or tag text
  ns: string; // namespace
  ver: string; // Sitecore version prefix, e.g. 10.4 or 10.4.1
  win: string; // Windows target, e.g. ltsc2022
  os: string; // OS build prefix
  from: string; // YYYY-MM-DD, local
  to: string; // YYYY-MM-DD, local
}

export interface State {
  view: View;
  filters: Filters;
  month: string; // calendar month YYYY-MM ('' = default)
  day: string; // selected calendar day YYYY-MM-DD
  sort: string; // Tags table order: a SORTS key, "-" first for descending; "" = newest first
}

/** Columns the Tags table can be sorted by. */
export const SORTS = ['image', 'type', 'os', 'win', 'updated'] as const;
const SORT_RE = /^-?(image|type|os|win|updated)$/;

export const FILTER_KEYS = ['q', 'ns', 'ver', 'win', 'os', 'from', 'to'] as const;

// Years 1900-2099 only: anything else is a typo, and 9999 would build a huge year picker.
const DATE_RE = /^(19|20)\d{2}-(0[1-9]|1[0-2])-\d{2}$/;
const MONTH_RE = /^(19|20)\d{2}-(0[1-9]|1[0-2])$/;

/** True for a real calendar day in YYYY-MM-DD form (rejects 2026-02-30, 2026-13-45, ...). */
export function isDay(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function emptyFilters(): Filters {
  return { q: '', ns: '', ver: '', win: '', os: '', from: '', to: '' };
}

function clean(value: string | null, max = 200): string {
  return (value ?? '').trim().slice(0, max);
}

export function parseState(search: string): State {
  const p = new URLSearchParams(search);
  const filters = emptyFilters();
  for (const key of FILTER_KEYS) filters[key] = clean(p.get(key));
  if (!isDay(filters.from)) filters.from = '';
  if (!isDay(filters.to)) filters.to = '';
  const view = p.get('view');
  const month = clean(p.get('month'));
  const day = clean(p.get('day'));
  const sort = clean(p.get('sort'), 20);
  return {
    view: (VIEWS as readonly string[]).includes(view ?? '') ? (view as View) : 'tags',
    filters,
    month: MONTH_RE.test(month) ? month : '',
    day: isDay(day) ? day : '',
    sort: SORT_RE.test(sort) && sort !== '-updated' ? sort : '',
  };
}

/** Only the filters, used for bookmarks. */
export function filtersQuery(filters: Filters): string {
  const p = new URLSearchParams();
  for (const key of FILTER_KEYS) if (filters[key]) p.set(key, filters[key]);
  return p.toString();
}

export function stateQuery(state: State): string {
  const p = new URLSearchParams();
  if (state.view !== 'tags') p.set('view', state.view);
  for (const key of FILTER_KEYS) if (state.filters[key]) p.set(key, state.filters[key]);
  if (state.view === 'tags' && state.sort) p.set('sort', state.sort);
  if (state.view === 'calendar') {
    if (state.month) p.set('month', state.month);
    if (state.day) p.set('day', state.day);
  }
  const query = p.toString();
  return query ? `?${query}` : location.pathname;
}
