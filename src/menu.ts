// A single-choice menu inside a <details> popover. It replaces a native <select>, whose
// open list the browser draws in its own (large, unstyled) way. The value lives in a
// hidden form field, so the filter form reads it like any other input.

import { h } from './dom.ts';

export interface Menu {
  setOptions(values: string[]): void;
  has(value: string): boolean;
}

/** hints: optional short explanations shown under some choices. */
export function menu(details: HTMLDetailsElement, field: HTMLInputElement, label: string, searchable = false, hints: Record<string, string> = {}): Menu {
  const panel = details.querySelector<HTMLElement>('.pop-panel')!;
  const summary = details.querySelector('summary')!;
  let values: string[] = [];

  const search = searchable
    ? h('input', { class: 'menu-search', attrs: { type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: `Find ${label.toLowerCase()}`, 'aria-label': `Find ${label.toLowerCase()}` } })
    : null;
  const list = h('div', { class: 'menu-list', attrs: { role: 'group', 'aria-label': label } });
  panel.replaceChildren(...(search ? [search] : []), list);

  const items = () => [...list.querySelectorAll<HTMLButtonElement>('button')];

  const paint = () => {
    const q = search?.value.trim().toLowerCase() ?? '';
    const shown = q ? values.filter((v) => v.toLowerCase().includes(q)) : ['', ...values];
    list.replaceChildren(
      ...shown.map((v) =>
        h(
          'button',
          { class: 'menu-item', attrs: { type: 'button', 'aria-pressed': String(v === field.value), 'data-value': v } },
          v || 'Any',
          hints[v] ? h('span', { class: 'menu-hint', text: hints[v] }) : null,
        ),
      ),
    );
    if (shown.length === 0) list.append(h('p', { class: 'hint', text: 'No matches' }));
  };

  const pick = (value: string) => {
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    details.open = false;
    summary.focus();
  };

  list.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (b) pick(b.dataset.value ?? '');
  });

  // Arrow keys move between choices; from the search box, Down enters the list and Enter picks the first.
  panel.addEventListener('keydown', (e) => {
    const all = items();
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? Math.min(i + 1, all.length - 1) : i - 1;
      if (next < 0) search?.focus();
      else all[next]?.focus();
    } else if (e.key === 'Enter' && e.target === search) {
      e.preventDefault();
      const first = all[0];
      if (first) pick(first.dataset.value ?? '');
    }
  });
  search?.addEventListener('input', paint);

  // Open in the click itself, not in the later "toggle" event, so keys typed right after
  // the click already land in the search box.
  summary.addEventListener('click', (e) => {
    e.preventDefault();
    details.open = !details.open;
    if (!details.open) return;
    if (search) search.value = '';
    paint();
    if (search) search.focus();
    else (items().find((b) => b.getAttribute('aria-pressed') === 'true') ?? items()[0])?.focus();
  });

  return {
    setOptions(next) {
      values = next;
      paint();
    },
    has: (value) => value === '' || values.includes(value),
  };
}
