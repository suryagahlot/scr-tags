// Saved filter combinations, kept only in this browser's localStorage. They live in the
// filter bar: "Save filters" appears once filters are set, and the "Saved" menu loads one.

import { h, icon } from './dom.ts';

export interface Bookmark {
  id: string;
  name: string;
  query: string; // filter query string without "?"
}

const KEY = 'scr-tags:bookmarks';
const MAX_NAME = 80;

function isBookmark(value: unknown): value is Bookmark {
  const b = value as Bookmark;
  return (
    typeof b === 'object' && b !== null &&
    typeof b.id === 'string' && b.id.length <= 64 &&
    typeof b.name === 'string' && b.name.length <= MAX_NAME &&
    typeof b.query === 'string' && b.query.length <= 2000
  );
}

export function loadBookmarks(): Bookmark[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(data) ? data.filter(isBookmark) : [];
  } catch {
    return [];
  }
}

function save(list: Bookmark[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Storage may be disabled or full; bookmarks then last for this page view only.
  }
}

interface Options {
  /** Filter query string (no "?") of the filters as currently set. */
  currentQuery: () => string;
  /** Short description of the current filters, used as the suggested name. */
  describe: () => string;
  /** Applies a saved query. */
  apply: (query: string) => void;
}

export interface Bookmarks {
  /** Updates the menu and the save button for the filters as currently set. */
  sync(): void;
}

/**
 * `menu` is the "Saved" popover (summary with a .val span, and a .pop-panel);
 * `saver` is the "Save filters" popover (summary and a .pop-panel).
 */
export function mountBookmarks(menu: HTMLDetailsElement, saver: HTMLDetailsElement, opts: Options): Bookmarks {
  let list = loadBookmarks();
  let editing = '';
  // The last deleted filter, kept for a few seconds so it can be restored with Undo.
  let deleted: { bookmark: Bookmark; index: number; timer: number } | null = null;
  const UNDO_MS = 6000;
  const announce = (text: string) => {
    const live = document.getElementById('announce');
    if (live) live.textContent = text;
  };
  const forgetDeleted = () => {
    if (deleted) clearTimeout(deleted.timer);
    deleted = null;
  };
  const menuSummary = menu.querySelector('summary')!;
  const menuVal = menuSummary.querySelector('.val')!;
  const ul = h('ul', { class: 'bm-list' });
  menu.querySelector('.pop-panel')!.append(ul, h('p', { class: 'hint', text: 'Saved in this browser only.' }));

  // Like the other filter menus: opening focuses the current (or first) entry, and the
  // arrow keys move between saved names.
  const links = () => [...ul.querySelectorAll<HTMLAnchorElement>('a')];
  menu.addEventListener('toggle', () => {
    if (!menu.open && deleted) {
      forgetDeleted(); // closing the menu confirms the delete
      sync();
    }
    if (menu.open) (ul.querySelector<HTMLAnchorElement>('a[aria-current]') ?? links()[0])?.focus();
  });
  ul.addEventListener('keydown', (e) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.target instanceof HTMLInputElement) return;
    const all = links();
    const row = (document.activeElement as HTMLElement | null)?.closest('li');
    const i = all.findIndex((a) => a.closest('li') === row);
    e.preventDefault();
    const next = e.key === 'ArrowDown' ? Math.min(i + 1, all.length - 1) : Math.max(i - 1, 0);
    all[next]?.focus();
  });

  // Save popover. Its fields sit inside the filter form, so their events must not reach it.
  const nameInput = h('input', { attrs: { id: 'bm-name', type: 'text', maxlength: MAX_NAME, autocomplete: 'off' } });
  const saveBtn = h('button', { class: 'btn btn-dark', attrs: { type: 'button' }, text: 'Save' });
  const savePanel = saver.querySelector<HTMLElement>('.pop-panel')!;
  savePanel.append(
    h('label', { attrs: { for: 'bm-name' }, text: 'Name these filters' }),
    h('div', { class: 'bm-form' }, nameInput, saveBtn),
  );
  savePanel.addEventListener('input', (e) => e.stopPropagation());
  savePanel.addEventListener('change', (e) => e.stopPropagation());

  const doSave = () => {
    const name = (nameInput.value.trim() || opts.describe()).slice(0, MAX_NAME);
    list = [...list, { id: crypto.randomUUID(), name, query: opts.currentQuery() }];
    save(list);
    saver.open = false;
    sync();
    menuSummary.focus();
  };
  saveBtn.addEventListener('click', doSave);
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      doSave();
    }
  });
  saver.addEventListener('toggle', () => {
    if (!saver.open) return;
    nameInput.value = opts.describe();
    nameInput.select();
  });

  function sync(focusKey?: string): void {
    const query = opts.currentQuery();
    const current = list.find((b) => b.query === query);
    menu.hidden = list.length === 0 && !deleted;
    if (menu.hidden) menu.open = false;
    menuSummary.classList.toggle('active', Boolean(current));
    menuVal.textContent = current ? `: ${current.name}` : ` · ${list.length}`;
    saver.hidden = !query || Boolean(current);
    if (saver.hidden) saver.open = false;
    const rows = list.map((b) => item(b, b === current));
    if (deleted) rows.splice(Math.min(deleted.index, rows.length), 0, undoRow(deleted.bookmark));
    ul.replaceChildren(...rows);
    if (focusKey) ul.querySelector<HTMLElement>(`[data-bm="${CSS.escape(focusKey)}"]`)?.focus();
  }

  /** Stands in for a just-deleted filter: "Deleted <name> · Undo", for a few seconds. */
  function undoRow(b: Bookmark): HTMLLIElement {
    return h(
      'li',
      { class: 'undo' },
      h('span', { class: 'muted', text: `Deleted “${b.name}”` }),
      h('button', {
        class: 'btn',
        attrs: { type: 'button', 'data-bm': 'undo' },
        text: 'Undo',
        on: {
          click: () => {
            if (!deleted) return;
            list = [...list.slice(0, deleted.index), deleted.bookmark, ...list.slice(deleted.index)];
            save(list);
            const id = deleted.bookmark.id;
            forgetDeleted();
            sync(`open-${id}`);
            announce(`Restored ${b.name}`);
          },
        },
      }),
    );
  }

  const iconButton = (label: string, name: 'pencil' | 'trash', key: string, onClick: () => void) =>
    h('button', { class: 'icon-btn', attrs: { type: 'button', 'aria-label': label, title: label.split(' ')[0], 'data-bm': key }, on: { click: onClick } }, icon(name, 15));

  function item(b: Bookmark, current: boolean): HTMLLIElement {
    if (editing === b.id) {
      const input = h('input', {
        attrs: { type: 'text', value: b.name, maxlength: MAX_NAME, 'aria-label': `New name for ${b.name}`, 'data-bm': `edit-${b.id}` },
      });
      const done = (commit: boolean) => {
        const name = input.value.trim().slice(0, MAX_NAME);
        if (commit && name) {
          list = list.map((x) => (x.id === b.id ? { ...x, name } : x));
          save(list);
        }
        editing = '';
        sync(`rename-${b.id}`);
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          done(true);
        }
        if (e.key === 'Escape') {
          e.stopPropagation(); // cancel the rename, keep the menu open
          done(false);
        }
      });
      input.addEventListener('input', (e) => e.stopPropagation());
      return h(
        'li',
        {},
        input,
        h('button', { class: 'btn', attrs: { type: 'button' }, text: 'Save', on: { click: () => done(true) } }),
        h('button', { class: 'btn', attrs: { type: 'button' }, text: 'Cancel', on: { click: () => done(false) } }),
      );
    }
    return h(
      'li',
      { class: current ? 'current' : '' },
      h('a', {
        attrs: { href: `?${b.query}`, 'data-bm': `open-${b.id}`, 'aria-current': current ? 'true' : undefined },
        text: b.name,
        on: {
          click: (e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            menu.open = false;
            opts.apply(b.query);
          },
        },
      }),
      iconButton(`Rename ${b.name}`, 'pencil', `rename-${b.id}`, () => {
        editing = b.id;
        sync(`edit-${b.id}`);
      }),
      iconButton(`Delete ${b.name}`, 'trash', `delete-${b.id}`, () => {
        forgetDeleted();
        const index = list.findIndex((x) => x.id === b.id);
        list = list.filter((x) => x.id !== b.id);
        save(list);
        deleted = {
          bookmark: b,
          index,
          timer: window.setTimeout(() => {
            const focusWasOnUndo = document.activeElement?.getAttribute('data-bm') === 'undo';
            deleted = null;
            sync();
            if (focusWasOnUndo) (links()[0] ?? menuSummary).focus();
          }, UNDO_MS),
        };
        sync('undo');
        announce(`Deleted ${b.name}. Undo is available for a few seconds.`);
      }),
    );
  }

  sync();
  return { sync: () => sync() };
}
