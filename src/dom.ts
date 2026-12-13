// Tiny element builders. Text always goes in via text nodes / textContent, never as HTML.

type Child = Node | string | null | undefined | false;

interface Props {
  class?: string;
  text?: string;
  attrs?: Record<string, string | number | boolean | undefined>;
  on?: { [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void };
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.text !== undefined) el.textContent = props.text;
  for (const [name, value] of Object.entries(props.attrs ?? {})) {
    if (/^on/i.test(name) || name === 'style') throw new Error(`attribute not allowed: ${name}`);
    if (value === undefined || value === false) continue;
    el.setAttribute(name, value === true ? '' : String(value));
  }
  for (const [type, handler] of Object.entries(props.on ?? {})) {
    el.addEventListener(type, handler as EventListener);
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child); // strings become text nodes
  }
  return el;
}

const ICONS = {
  arrow: 'M3 8h10M9 4l4 4-4 4',
  chevron: 'M4 6l4 4 4-4',
  bell: 'M8 2a4 4 0 0 0-4 4v3l-1.5 2h11L12 9V6a4 4 0 0 0-4-4zM6.5 13.5a1.5 1.5 0 0 0 3 0',
  external: 'M9.5 2.5h4v4M13.5 2.5 7.5 8.5M11.5 9.5v4h-9v-9h4',
  x: 'M4 4l8 8M12 4l-8 8',
  copy: 'M5.5 5.5h7.5v8h-7.5zM3 10.5V2.5h7.5',
  check: 'M3 8.5l3 3 7-7',
  pencil: 'M10.5 2.5l3 3-8 8h-3v-3z',
  trash: 'M2.5 4.5h11M6.5 4.5V2.5h3v2M4 4.5l.7 9h6.6l.7-9',
} as const;

/** A link that opens in a new tab, marked with an icon and a screen-reader note. */
export function externalLink(href: string, text: string, opts: { class?: string; title?: string } = {}): HTMLAnchorElement {
  return h(
    'a',
    { class: ['ext', opts.class].filter(Boolean).join(' '), attrs: { href, title: opts.title, target: '_blank', rel: 'noopener noreferrer' } },
    text,
    icon('external', 11),
    h('span', { class: 'sr-only', text: ' (opens in a new tab)' }),
  );
}

/** A decorative stroke icon (hidden from assistive tech). */
export function icon(name: keyof typeof ICONS, size = 14): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

export function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
}

/** Digest shown short; the full value is in the DOM (selectable, copyable) and on hover. */
export function digestEl(digest: string): HTMLElement {
  return h('code', { class: 'digest', text: digest.slice(7), attrs: { title: digest } });
}

/**
 * A small button that copies text to the clipboard. It shows a check mark for a moment and
 * announces the result through the page's polite live region.
 */
export function copyButton(text: string, what: string): HTMLButtonElement {
  const label = `Copy ${what}`;
  const button = h('button', { class: 'copy-btn', attrs: { type: 'button', 'aria-label': `${label}: ${text}`, title: label } }, icon('copy', 13));
  let timer = 0;
  button.addEventListener('click', async (e) => {
    e.stopPropagation(); // e.g. inside a <summary>, copying must not toggle it
    e.preventDefault();
    let ok = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      ok = false;
    }
    const live = document.getElementById('announce');
    if (live) live.textContent = ok ? `Copied ${text}` : 'Copy failed: select the text and copy it instead.';
    button.replaceChildren(icon(ok ? 'check' : 'x', 13));
    button.classList.toggle('copied', ok);
    button.title = ok ? 'Copied' : 'Copy failed';
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      button.replaceChildren(icon('copy', 13));
      button.classList.remove('copied');
      button.title = label;
    }, 1500);
  });
  return button;
}
