// Accessible autocomplete for a text input (WAI-ARIA 1.2 combobox with a listbox popup).
// The input stays a normal form field: free text is always allowed, suggestions are optional.

import { h } from './dom.ts';

export interface Suggestion {
  value: string; // what goes into the input when picked
  label: string;
  meta?: string;
  group: string;
  mono?: boolean;
  /** Shown small on its own line above the label, e.g. the image of an image:tag suggestion. */
  context?: string;
}

let uid = 0;

/** Splits `label` around the first case-insensitive match of `query`, for highlighting. */
/** Text from start to end of full, with the part inside [from, to) marked. */
function marked(full: string, start: number, end: number, from: number, to: number): Node[] {
  const a = Math.max(start, Math.min(from, end));
  const b = Math.max(a, Math.min(to, end));
  if (a === b) return [document.createTextNode(full.slice(start, end))];
  return [
    document.createTextNode(full.slice(start, a)),
    h('mark', { text: full.slice(a, b) }),
    document.createTextNode(full.slice(b, end)),
  ];
}

/**
 * The option's text with the query marked. With a context (e.g. the image of image:tag), the match
 * is found in "context:label", so a query like "cm:10.4" marks across both lines.
 */
function optionText(item: Suggestion, query: string): Node[] {
  const full = item.context ? `${item.context}:${item.label}` : item.label;
  const i = query ? full.toLowerCase().indexOf(query.toLowerCase()) : -1;
  const [from, to] = i < 0 ? [0, 0] : [i, i + query.length];
  if (!item.context) return [h('span', {}, ...marked(full, 0, full.length, from, to))];
  const cut = item.context.length + 1; // after the ":"
  return [
    h(
      'span',
      { class: 'lb-text' },
      h('span', { class: 'lb-context' }, ...marked(full, 0, cut, from, to)),
      h('span', { class: 'lb-label' }, ...marked(full, cut, full.length, from, to)),
    ),
  ];
}

export function combobox(
  input: HTMLInputElement,
  list: HTMLElement,
  suggest: (query: string) => Suggestion[],
): void {
  const prefix = `cb${++uid}`;
  let items: Suggestion[] = [];
  let active = -1;

  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  };

  const setActive = (index: number) => {
    active = index;
    list.querySelectorAll<HTMLElement>('[role="option"]').forEach((el, i) => {
      el.setAttribute('aria-selected', String(i === index));
      if (i === index) el.scrollIntoView({ block: 'nearest' });
    });
    if (index >= 0) input.setAttribute('aria-activedescendant', `${prefix}-${index}`);
    else input.removeAttribute('aria-activedescendant');
  };

  const pick = (index: number) => {
    const item = items[index];
    if (!item) return;
    input.value = item.value;
    close();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const open = () => {
    const query = input.value.trim();
    items = suggest(query);
    if (items.length === 0) return close();
    const nodes: Node[] = [];
    let group = '';
    items.forEach((item, i) => {
      if (item.group !== group) {
        group = item.group;
        nodes.push(h('div', { class: 'lb-group', attrs: { role: 'presentation' }, text: group }));
      }
      nodes.push(
        h(
          'div',
          {
            class: item.mono ? 'lb-option mono' : 'lb-option',
            attrs: { role: 'option', id: `${prefix}-${i}`, 'aria-selected': 'false' },
            on: {
              // pointerdown keeps focus in the input; click picks.
              pointerdown: (e) => e.preventDefault(),
              click: () => pick(i),
            },
          },
          ...optionText(item, query),
          item.meta ? h('span', { class: 'lb-meta', text: item.meta }) : null,
        ),
      );
    });
    nodes.push(h('div', { class: 'lb-help', attrs: { 'aria-hidden': 'true' }, text: '↑↓ to move · Enter to pick · Esc to close' }));
    list.replaceChildren(...nodes);
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    setActive(-1);
  };

  input.addEventListener('input', (e) => {
    if (e.isTrusted) open(); // our own synthetic event after a pick must not reopen the list
  });
  input.addEventListener('focus', open);
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (e) => {
    const isOpen = !list.hidden;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) open();
      else setActive(Math.min(active + 1, items.length - 1));
    } else if (e.key === 'ArrowUp' && isOpen) {
      e.preventDefault();
      setActive(Math.max(active - 1, -1));
    } else if (e.key === 'Enter' && isOpen && active >= 0) {
      e.preventDefault();
      pick(active);
    } else if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      e.stopPropagation(); // don't also close a surrounding popover
      close();
    }
  });
}
