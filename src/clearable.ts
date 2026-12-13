// A "×" button inside a text box that empties it, shown only while the box has text.
// Browsers differ (Chrome draws one for type="search", Firefox doesn't, none for type="text"),
// so this replaces the native one everywhere.

import { h, icon } from './dom.ts';

/** Wraps `input` with a clear button. Returns a function to call after setting the value in code. */
export function clearable(input: HTMLInputElement, label: string): () => void {
  const button = h('button', { class: 'clear-btn', attrs: { type: 'button', 'aria-label': label, title: label } }, icon('x', 14));
  const wrap = h('span', { class: 'clearable' });
  input.replaceWith(wrap);
  wrap.append(input, button);

  const sync = () => {
    button.hidden = input.value === '';
  };
  input.addEventListener('input', sync);
  button.addEventListener('click', () => {
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  });
  sync();
  return sync;
}
