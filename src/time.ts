import { h } from './dom.ts';

// Times are shown in one zone, the viewer's choice: their local time (default) or UTC.
// Each time shows once; hovering it gives the other zone and where the time came from.
// Days (calendar, day headings, the date filter) follow the same choice.

export type Zone = 'local' | 'utc';

const ZONE_KEY = 'scr-tags:zone';

function readZone(): Zone {
  try {
    return localStorage.getItem(ZONE_KEY) === 'utc' ? 'utc' : 'local';
  } catch {
    return 'local';
  }
}

let zone: Zone = readZone();

export function getZone(): Zone {
  return zone;
}

export function setZone(next: Zone): void {
  zone = next;
  try {
    localStorage.setItem(ZONE_KEY, next);
  } catch {
    // Storage may be disabled; the choice then lasts for this page view.
  }
}

// dateStyle/timeStyle can't be combined with timeZoneName, so the fields are spelled out.
function formats(timeZone: string | undefined) {
  const o = { timeZone };
  return {
    full: new Intl.DateTimeFormat(undefined, { ...o, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }),
    short: new Intl.DateTimeFormat(undefined, { ...o, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }),
    time: new Intl.DateTimeFormat(undefined, { ...o, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }),
    date: new Intl.DateTimeFormat(undefined, { ...o, year: 'numeric', month: 'short', day: 'numeric' }),
  };
}
const LOCAL = formats(undefined);
const UTC = formats('UTC');
const fmt = () => (zone === 'utc' ? UTC : LOCAL);
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'long' });

/** "2026-12-11T17:03:35Z" -> "2026-12-11 17:03:35 UTC": exact, for hover text. */
export function utcText(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
}

/** Date and time in the chosen zone, e.g. "Dec 11, 2026, 6:14 PM EST". */
export function fullText(iso: string): string {
  return fmt().full.format(new Date(iso));
}

/** Short date and time in the chosen zone, e.g. "Dec 11, 6:14 PM EST". */
export function shortText(iso: string): string {
  return fmt().short.format(new Date(iso));
}

/** Time of day in the chosen zone, e.g. "8:43 AM EST". */
export function timeText(iso: string): string {
  return fmt().time.format(new Date(iso));
}

/** The same moment in the other zone, for hover text. */
export function otherZoneText(iso: string): string {
  return zone === 'utc' ? LOCAL.full.format(new Date(iso)) : utcText(iso);
}

/** Hover text for a time: the other zone, and where the time came from when known. */
export function timeTitle(iso: string, origin?: string): string {
  return origin ? `${origin}: ${otherZoneText(iso)}` : otherZoneText(iso);
}

/** Calendar day "YYYY-MM-DD" of a timestamp in the chosen zone. */
export function dayKey(ms: number): string {
  if (zone === 'utc') return new Date(ms).toISOString().slice(0, 10);
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** "just now", "5 minutes ago", "3 hours ago", "yesterday", or a date for anything older than a week. */
export function ago(iso: string, now = Date.now()): string {
  const seconds = Math.round((Date.parse(iso) - now) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return 'just now';
  if (abs < 3600) return relative.format(Math.round(seconds / 60), 'minute');
  if (abs < 86400) return relative.format(Math.round(seconds / 3600), 'hour');
  if (abs < 7 * 86400) return relative.format(Math.round(seconds / 86400), 'day');
  return fmt().date.format(new Date(iso));
}

/**
 * A timestamp: relative time on top, then the time in the chosen zone. Hovering shows the
 * other zone and where the time came from (e.g. "registry", "source").
 */
export function timeEl(iso: string, origin: string): HTMLElement {
  return h(
    'span',
    { class: 'ts', attrs: { title: timeTitle(iso, `${origin} time`) } },
    h('time', { attrs: { datetime: iso }, text: ago(iso) }),
    h('span', { class: 'ts-sub', text: shortText(iso) }),
  );
}
