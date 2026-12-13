import { mountBookmarks, type Bookmarks } from './bookmarks.ts';
import { clearable } from './clearable.ts';
import { combobox, type Suggestion } from './combobox.ts';
import { assignDays, currentValidator, loadData, type Data, type Row } from './data.ts';
import { byId, externalLink, h, icon } from './dom.ts';
import { startLive } from './live.ts';
import { menu, type Menu } from './menu.ts';
import { datepicker } from './datepicker.ts';
import { FILTER_KEYS, emptyFilters, filtersQuery, parseState, stateQuery, type Filters, type State } from './state.ts';
import { mountTheme } from './theme.ts';
import { ago, dayKey, fullText, getZone, shortText, setZone, timeTitle, type Zone } from './time.ts';
import { renderCalendar } from './views/calendar.ts';
import { TAG_LIST_URL, type ViewContext } from './views/common.ts';
import { renderFeed } from './views/feed.ts';
import { renderProducts } from './views/products.ts';
import { renderTags } from './views/tags.ts';

const form = byId<HTMLFormElement>('filters');
const results = byId<HTMLElement>('results');
const announce = byId<HTMLElement>('announce');
const notice = byId<HTMLElement>('notice');

let data: Data;

// Namespace / Version / Windows: custom menus writing to hidden form fields.
const menus: Partial<Record<keyof Filters, Menu>> = {
  ns: menu(byId<HTMLDetailsElement>('pop-ns'), field('ns') as HTMLInputElement, 'Namespace'),
  ver: menu(byId<HTMLDetailsElement>('pop-ver'), field('ver') as HTMLInputElement, 'Version', true),
  win: menu(byId<HTMLDetailsElement>('pop-win'), field('win') as HTMLInputElement, 'Windows', false, {
    '1809': 'Same OS as ltsc2019 (10.0.17763), older tag name',
    ltsc2019: 'Windows Server 2019 · 10.0.17763',
    ltsc2022: 'Windows Server 2022 · 10.0.20348',
    ltsc2025: 'Windows Server 2025 · 10.0.26100',
    preview: "Not a Windows version: Sitecore's tag list uses it for Linux images",
  }),
};
let state: State = parseState(location.search);
let bookmarks: Bookmarks | undefined;
const clearButtons: (() => void)[] = []; // keep the search boxes' × in step with their values

type Renderer = (root: HTMLElement, data: Data, state: State, ctx: ViewContext) => string;
const renderers: Record<State['view'], Renderer> = {
  tags: renderTags,
  products: renderProducts,
  calendar: renderCalendar,
  feed: renderFeed,
};

const ctx: ViewContext = {
  navigate(change) {
    state = { ...state, ...change };
    commit(true);
  },
  changed: new Set(),
  newSince: '',
};

// --- Form <-> state -------------------------------------------------------------

function field(key: keyof Filters): HTMLInputElement {
  return form.elements.namedItem(key) as HTMLInputElement;
}

function writeForm(filters: Filters): void {
  for (const key of FILTER_KEYS) {
    // Menus only accept known values; unknown values from the URL fall back to "Any".
    if (menus[key] && !menus[key].has(filters[key])) filters[key] = '';
    field(key).value = filters[key];
  }
  syncFilterChips();
}

function readForm(): Filters {
  const filters = emptyFilters();
  for (const key of FILTER_KEYS) filters[key] = field(key).value.trim();
  return filters;
}

const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

function dateLabel(from: string, to: string): string {
  const fmt = (d: string) => shortDate.format(new Date(`${d}T00:00`));
  if (from && to) return `${fmt(from)} – ${fmt(to)}`;
  if (from) return `since ${fmt(from)}`;
  if (to) return `until ${fmt(to)}`;
  return '';
}

/** Highlights active filters and shows their values on the popover buttons. */
function syncFilterChips(): void {
  const f = readForm();
  for (const el of form.querySelectorAll<HTMLElement>('[data-filter]')) {
    const key = el.dataset.filter;
    const value = key === 'date' ? dateLabel(f.from, f.to) : f[key as keyof Filters] ?? '';
    el.classList.toggle('active', Boolean(value));
    const val = el.querySelector('.val');
    if (val) val.textContent = value ? `: ${value}` : '';
  }
  byId('clear-all').hidden = !FILTER_KEYS.some((k) => f[k]);
  bookmarks?.sync();
  for (const sync of clearButtons) sync();
}

function describe(filters: Filters): string {
  const parts = FILTER_KEYS.filter((k) => filters[k]).map((k) => filters[k]);
  return parts.length ? parts.join(' · ') : 'All tags';
}

// --- Suggestions ------------------------------------------------------------------

function suggestSearch(query: string): Suggestion[] {
  if (query.length < 2) return [];
  const q = query.toLowerCase();
  const images = data.options.images.filter((n) => n.includes(q));
  images.sort((a, b) => Number(!a.endsWith(q)) - Number(!b.endsWith(q)) || a.length - b.length || a.localeCompare(b));
  const seen = new Set<string>();
  const tags: Row[] = [];
  for (const r of data.rows) {
    if (tags.length >= 3) break;
    if (r.t.kind === 'moving' && r.search.includes(q) && !seen.has(r.search)) {
      seen.add(r.search);
      tags.push(r);
    }
  }
  const imageGroup = `Images · ${Math.min(5, images.length)} of ${images.length}`;
  return [
    ...images.slice(0, 5).map((n) => ({ value: n, label: n, meta: `${data.tagCounts.get(n) ?? 0} tags`, group: imageGroup })),
    ...tags.map((r) => ({ value: `${r.image}:${r.t.tag}`, label: r.t.tag, context: r.image, meta: 'moving', group: 'Moving tags', mono: true })),
  ];
}

const RELEASES: [string, string][] = [
  ['10.0.17763', 'ltsc2019'],
  ['10.0.20348', 'ltsc2022'],
  ['10.0.26100', 'ltsc2025'],
];

function suggestOs(query: string): Suggestion[] {
  const releases = RELEASES.filter(([b]) => b.startsWith(query) && b !== query)
    .map(([b, name]) => ({ value: b, label: b, meta: `all ${name} builds`, group: 'Windows release' }));
  const builds = query.length >= 3 ? data.options.osBuilds.filter((b) => b.startsWith(query) && b !== query).slice(0, 6) : [];
  return [...releases, ...builds.map((b) => ({ value: b, label: b, group: 'Exact build', mono: true }))];
}

// --- Rendering --------------------------------------------------------------------

/** Updates the URL and re-renders, keeping keyboard focus on the equivalent control. */
function commit(push: boolean): void {
  const url = stateQuery(state);
  if (url !== `${location.search || location.pathname}`) {
    if (push) history.pushState(null, '', url);
    else history.replaceState(null, '', url);
  }
  render();
}

function render(): void {
  // Calendar picker items have no key: fall back to the picker's button, so focus survives a re-render.
  const active = document.activeElement as HTMLElement | null;
  const focusKey = active?.dataset?.key ?? active?.closest('details.pop')?.querySelector<HTMLElement>('summary')?.dataset.key;
  for (const a of document.querySelectorAll<HTMLAnchorElement>('.tabs a')) {
    const view = a.dataset.view as State['view'];
    a.href = stateQuery({ ...state, view, month: '', day: '' });
    if (view === state.view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  // The date filter means the publish day on the Calendar (what it counts), the update time elsewhere.
  const dateWord = state.view === 'calendar' ? 'Published' : 'Updated';
  const dateChip = form.querySelector<HTMLElement>('[data-filter="date"]');
  if (dateChip?.firstChild) dateChip.firstChild.textContent = dateWord;
  byId('datepicker').setAttribute('aria-label', `${dateWord} between`);
  renderCounts();
  results.replaceChildren();
  announce.textContent = renderers[state.view](results, data, state, ctx);
  if (focusKey) results.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`)?.focus();
}

/** Local | UTC switch: times and day grouping everywhere follow it. */
function mountZone(group: HTMLElement): void {
  const buttons = [...group.querySelectorAll<HTMLButtonElement>('[data-zone]')];
  const sync = () => {
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.zone === getZone()));
  };
  for (const b of buttons) {
    b.addEventListener('click', () => {
      const next = b.dataset.zone as Zone;
      if (next === getZone()) return;
      setZone(next);
      sync();
      if (!data) return;
      assignDays(data);
      renderStats();
      render();
    });
  }
  sync();
}

function renderCounts(): void {
  const fresh = data.events.filter((e) => e.ev.detectedAt > ctx.newSince).length;
  const badge = byId('feed-badge');
  badge.hidden = fresh === 0;
  badge.textContent = fresh > 99 ? '99+' : String(fresh);
  badge.title = `${fresh} new since you opened this page`;
}

/** The summary cards; the accent one shows the latest push to the registry and when the data was refreshed. */
function renderStats(): void {
  const { generatedAt, repositories } = data.tags;
  const all = repositories.flatMap((r) => r.tags);
  const moving = all.filter((t) => t.kind === 'moving').length;
  const lagging = all.filter((t) => t.sourceDigest).length;
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const today = dayKey(Date.now());
  const week = data.events.filter((e) => e.ev.detectedAt >= weekAgo).length;
  const todayCount = data.events.filter((e) => e.day === today).length;

  byId('st-images').textContent = repositories.length.toLocaleString();
  byId('st-images-sub').textContent = `in ${data.options.namespaces.length} namespaces`;
  byId('st-tags').textContent = all.length.toLocaleString();
  byId('st-tags-sub').textContent = `${moving.toLocaleString()} moving, ${(all.length - moving).toLocaleString()} fixed`;
  // Until a week of history exists, say when recording started instead of implying 7 days.
  const firstEvent = data.events.at(-1)?.ev.detectedAt;
  byId('st-changes-label').textContent =
    firstEvent && firstEvent > weekAgo ? `Changes since ${shortDate.format(new Date(firstEvent))}` : 'Changes, last 7 days';
  byId('st-changes').textContent = week.toLocaleString();
  byId('st-changes-sub').textContent = `${todayCount.toLocaleString()} today`;
  byId('st-changes-sub').title = getZone() === 'utc' ? 'Today in UTC' : 'Today in your local time';
  // Rows are sorted by the registry's update time, newest first: the first is the latest push.
  const latest = data.rows[0];
  if (latest) {
    const when = latest.updated;
    byId('st-fresh').replaceChildren(h('time', { attrs: { datetime: when, title: `${fullText(when)} · ${timeTitle(when)}` }, text: ago(when) }));
    byId('subtitle').replaceChildren(
      h('span', { class: 'tag-name', attrs: { title: `${latest.image}:${latest.t.tag}` }, text: `${latest.image}:${latest.t.tag}` }),
    );
  }
  // When this tool's data file was last rewritten (only when a check finds something new).
  byId('refreshed').replaceChildren(
    'Refreshed ',
    h('time', { attrs: { datetime: generatedAt, title: timeTitle(generatedAt) }, text: shortText(generatedAt) }),
    ' · ',
    externalLink(TAG_LIST_URL, lagging ? `${lagging.toLocaleString()} ahead of tag list` : 'Tag list', {
      title: "Sitecore's published tag list (sitecore-tags.json) can lag the registry; this many tags here are newer than it.",
    }),
  );
}

function fillOptions(): void {
  byId('f-q').setAttribute('placeholder', `Search ${data.options.images.length} images or tags`);
  menus.ns?.setOptions(data.options.namespaces);
  menus.ver?.setOptions(data.options.versions);
  menus.win?.setOptions(data.options.targets);
}

// --- Live updates -----------------------------------------------------------------

/** Moving tags whose digest or OS build differ between two loads. */
function movedTags(before: Data, after: Data): Row[] {
  const old = new Map(before.rows.map((r) => [`${r.image}:${r.t.tag}`, r.t]));
  return after.rows.filter((r) => {
    if (r.t.kind !== 'moving') return false;
    const prev = old.get(`${r.image}:${r.t.tag}`);
    return !prev || prev.digest !== r.t.digest || prev.osBuild !== r.t.osBuild;
  });
}

function showNotice(latest: Row[]): void {
  const total = ctx.changed.size;
  const example = latest[0];
  notice.replaceChildren(
    h('span', { class: 'bell' }, icon('bell', 18)),
    h(
      'span',
      { class: 'notice-text' },
      h('strong', { text: `${total} moving ${total === 1 ? 'tag' : 'tags'} changed` }),
      ' since you opened this page.',
      example ? ` ${example.image}:${example.t.tag} now points to ${example.t.osBuild ? `OS build ${example.t.osBuild}` : 'a new digest'}.` : '',
    ),
    h('button', { class: 'link-btn', attrs: { type: 'button' }, text: 'Show changes', on: { click: () => ctx.navigate({ view: 'feed', month: '', day: '' }) } }),
    h('button', { class: 'close', attrs: { type: 'button', 'aria-label': 'Dismiss' }, text: '×', on: { click: () => (notice.hidden = true) } }),
  );
  notice.hidden = false;
}

async function checkForUpdates(): Promise<void> {
  const validator = await currentValidator();
  if (validator && validator === data.validator) return;
  const next = await loadData();
  if (next.tags.generatedAt === data.tags.generatedAt) {
    data = next;
    return;
  }
  const moved = movedTags(data, next);
  for (const r of moved) ctx.changed.add(`${r.image}:${r.t.tag}`);
  data = next;
  fillOptions();
  renderStats();
  writeForm(state.filters);
  render();
  if (moved.length) showNotice(moved);
}

// --- Wiring -----------------------------------------------------------------------

function wirePopovers(): void {
  const pops = [...document.querySelectorAll<HTMLDetailsElement>('details.pop')];
  document.addEventListener('click', (e) => {
    // composedPath: a click can re-render the panel, detaching its target before this runs.
    const path = e.composedPath();
    for (const d of pops) if (d.open && !path.includes(d)) d.open = false;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    for (const d of pops) {
      if (d.open) {
        d.open = false;
        d.querySelector('summary')?.focus();
      }
    }
  });
  for (const d of pops) {
    d.addEventListener('toggle', () => {
      if (!d.open) return;
      for (const other of pops) if (other !== d) other.open = false;
      // Keep the panel on screen: anchor it to the right edge when it would overflow.
      const panel = d.querySelector<HTMLElement>('.pop-panel');
      if (panel && !d.classList.contains('pop-right')) {
        panel.classList.remove('flip');
        if (panel.getBoundingClientRect().right > document.documentElement.clientWidth - 8) panel.classList.add('flip');
      }
      d.querySelector<HTMLInputElement>('.pop-panel input')?.focus();
    });
  }
}

function wireUp(): void {
  // The sticky filter bar can wrap to two lines; the sticky table header sits just below it.
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--filters-h', `${form.offsetHeight}px`);
  }).observe(form);
  // Mark the bar while it is stuck to the top of the window (it then gets a background).
  new IntersectionObserver(([entry]) => form.classList.toggle('stuck', entry !== undefined && entry.intersectionRatio < 1), {
    rootMargin: '-1px 0px 0px 0px',
    threshold: 1,
  }).observe(form);
  let timer = 0;
  const onChange = () => {
    syncFilterChips();
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      state = { ...state, filters: readForm() }; // keep the Calendar's month and selected day
      commit(false);
    }, 150);
  };
  form.addEventListener('input', onChange);
  byId('f-q').addEventListener('input', onChange); // lives in the header, outside the form element
  form.addEventListener('reset', () => {
    // Reset doesn't clear hidden fields; the rest are cleared by the browser right after this.
    for (const key of [...Object.keys(menus), 'from', 'to'] as (keyof Filters)[]) field(key).value = '';
    window.setTimeout(onChange);
  });
  // Keep the "last changed" card's relative time current.
  window.setInterval(renderStats, 60_000);
  form.addEventListener('submit', (e) => e.preventDefault());

  document.querySelector('.tabs')?.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest('a');
    const me = e as MouseEvent;
    if (!a || me.metaKey || me.ctrlKey || me.shiftKey || me.button !== 0) return;
    e.preventDefault();
    state = { ...state, view: (a.dataset.view as State['view']) ?? 'tags', month: '', day: '' };
    commit(true);
  });

  window.addEventListener('popstate', () => {
    state = parseState(location.search);
    writeForm(state.filters);
    render();
  });

  clearButtons.push(clearable(byId<HTMLInputElement>('f-q'), 'Clear search'), clearable(byId<HTMLInputElement>('f-os'), 'Clear OS build'));
  combobox(byId<HTMLInputElement>('f-q'), byId('f-q-list'), suggestSearch);
  combobox(byId<HTMLInputElement>('f-os'), byId('f-os-list'), suggestOs);
  datepicker(byId<HTMLDetailsElement>('pop-date'), byId('datepicker'), field('from'), field('to'));
  wirePopovers();

  // Read the form, not `state`: state catches up only after the input debounce.
  bookmarks = mountBookmarks(byId<HTMLDetailsElement>('pop-saved'), byId<HTMLDetailsElement>('pop-save'), {
    currentQuery: () => filtersQuery(readForm()),
    describe: () => describe(readForm()),
    apply: (query) => {
      state = { ...parseState(query), view: state.view, month: state.month, day: state.day };
      writeForm(state.filters);
      syncFilterChips();
      commit(true);
      results.focus({ preventScroll: true }); // keep the filters in view
    },
  });

  startLive({
    choices: byId('refresh-every'),
    button: byId<HTMLButtonElement>('refresh-now'),
    status: byId('live'),
    label: byId('live-label'),
    statusText: byId('live-text'),
    check: checkForUpdates,
  });
}

async function start(): Promise<void> {
  mountTheme(byId<HTMLButtonElement>('theme'));
  mountZone(byId('zone'));
  try {
    data = await loadData();
  } catch (error) {
    byId('subtitle').textContent = 'The data could not be loaded or failed validation.';
    results.replaceChildren(h('p', { class: 'error', text: error instanceof Error ? error.message : String(error) }));
    return;
  }
  ctx.newSince = data.tags.generatedAt;
  fillOptions();
  renderStats();
  writeForm(state.filters);
  wireUp();
  commit(false);
}

void start();
