import { filterRows, type Data, type Row } from '../data.ts';
import { copyButton, digestEl, h, icon } from '../dom.ts';
import type { State } from '../state.ts';
import { ago } from '../time.ts';
import { changedFlag, empty, provenanceNotes, updatedEl, type ViewContext } from './common.ts';

const byTagDesc = new Intl.Collator('en', { numeric: true }).compare;

/** Windows target for a Windows OS build, e.g. 10.0.20348.x -> ltsc2022. */
const BUILD_TARGETS: Record<string, string> = { '17763': 'ltsc2019', '20348': 'ltsc2022', '26100': 'ltsc2025' };

function targetOf(osBuild: string): string {
  return BUILD_TARGETS[osBuild.split('.')[2] ?? ''] ?? (osBuild || 'n/a');
}

function fixedTags(data: Data, image: string, digest: string): Node {
  const tags = data.fixedByDigest.get(`${image}|${digest}`);
  if (!tags) return h('span', { class: 'muted', text: 'No fixed tag with this digest yet' });
  return h('span', { class: 'fixed-tags' }, ...tags.map((tag) => h('span', { class: 'with-copy' }, tag, copyButton(tag, 'fixed tag'))));
}

function pointsTo(data: Data, { image, t }: Row, win: string): Node {
  if (t.platforms) {
    // With a Windows filter set, show only that platform's fixed tag.
    const matching = t.platforms.filter((p) => targetOf(p.osBuild) === win);
    const platforms = matching.length ? matching : t.platforms;
    return h(
      'div',
      { class: 'points' },
      ...platforms.map((p) =>
        h('span', {}, h('span', { class: 'plat', text: `${targetOf(p.osBuild)} →` }), fixedTags(data, image, p.digest)),
      ),
    );
  }
  return h('div', { class: 'points' }, h('span', {}, icon('arrow', 12), fixedTags(data, image, t.digest)));
}

function tagRow(data: Data, row: Row, changed: boolean, win: string): HTMLTableRowElement {
  const { t } = row;
  return h(
    'tr',
    {},
    h(
      'th',
      { attrs: { scope: 'row' } },
      h('div', { class: 'tag-name' }, t.tag, copyButton(t.tag, 'tag'), changed ? changedFlag() : null),
      t.platforms ? h('div', { class: 'img-name', text: 'multi-platform' }) : null,
    ),
    h('td', {}, pointsTo(data, row, win)),
    h('td', { class: 'build', text: t.osBuild || (t.platforms ? `${t.platforms.length} platforms` : 'n/a') }),
    h(
      'td',
      {},
      h('span', { class: 'with-copy' }, digestEl(t.digest), copyButton(t.digest, 'digest')),
      ...provenanceNotes(t),
    ),
    h('td', {}, updatedEl(t)),
  );
}

function productTable(data: Data, image: string, rows: Row[], ctx: ViewContext, win: string): HTMLElement {
  const headers = ['Moving tag', 'Points to', 'OS build', 'Digest', 'Updated'];
  return h(
    'div',
    { class: 'table-wrap', attrs: { tabindex: 0, role: 'region', 'aria-label': `Moving tags of ${image}` } },
    h(
      'table',
      { class: 'table' },
      h('thead', {}, h('tr', {}, ...headers.map((x) => h('th', { attrs: { scope: 'col' }, text: x })))),
      h('tbody', {}, ...rows.map((r) => tagRow(data, r, ctx.changed.has(`${image}:${r.t.tag}`), win))),
    ),
  );
}

export function renderProducts(root: HTMLElement, data: Data, state: State, ctx: ViewContext): string {
  const groups = new Map<string, Row[]>();
  for (const row of filterRows(data.rows, state.filters)) {
    if (row.t.kind !== 'moving') continue;
    const list = groups.get(row.image);
    if (list) list.push(row);
    else groups.set(row.image, [row]);
  }
  if (groups.size === 0) {
    root.append(empty('No moving tags match these filters', 'Products list moving tags only, such as 10.4.1-ltsc2022.'));
    return 'No products match.';
  }

  // Most recently updated images first: active products before ones untouched for years.
  const latestOf = new Map([...groups].map(([image, rows]) => [image, rows.reduce((max, r) => (r.t.updated > max ? r.t.updated : max), '')]));
  const images = [...groups.keys()].sort((a, b) => (latestOf.get(b) ?? '').localeCompare(latestOf.get(a) ?? '') || a.localeCompare(b));
  const n = images.length;
  const openAll = images.length <= 3;
  root.append(
    h('h2', { class: 'sr-only', text: 'Products' }),
    h('p', {
      class: 'count-line',
      text: `${n.toLocaleString()} ${n === 1 ? 'image' : 'images'} with matching moving tags, most recently updated first. Each moving tag shows the fixed tag it points to right now, matched by digest.`,
    }),
    ...images.map((image) => {
      const rows = (groups.get(image) ?? []).sort((a, b) => byTagDesc(b.t.tag, a.t.tag));
      const latest = latestOf.get(image) ?? '';
      const changedCount = rows.filter((r) => ctx.changed.has(`${image}:${r.t.tag}`)).length;
      const details = h(
        'details',
        { class: 'card product', attrs: { open: openAll } },
        h(
          'summary',
          { attrs: { 'data-key': `product-${image}` } },
          icon('chevron', 12),
          h('h3', { class: 'product-name', text: image }),
          h('span', { class: 'badge badge-moving', text: `${rows.length} moving ${rows.length === 1 ? 'tag' : 'tags'}` }),
          changedCount ? h('span', { class: 'flag flag-changed', text: `${changedCount} CHANGED` }) : null,
          h('span', { class: 'spacer' }),
          h('span', { class: 'muted', text: `Updated ${ago(latest)}` }),
        ),
      );
      // Tables are built on first open, to keep filtering fast.
      const fill = () => {
        if (details.open && details.childElementCount === 1) details.append(productTable(data, image, rows, ctx, state.filters.win));
      };
      details.addEventListener('toggle', fill);
      fill();
      return details;
    }),
  );
  return `${n.toLocaleString()} ${n === 1 ? 'product matches' : 'products match'}.`;
}
