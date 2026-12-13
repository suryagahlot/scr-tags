// Loads and indexes the data once, so each filter pass is a cheap linear scan.

import {
  tagVersion,
  validateHistoryFile,
  validateTagsFile,
  type HistoryEvent,
  type HistoryFile,
  type TagRecord,
  type TagsFile,
} from './shared/schema.ts';
import type { Filters } from './state.ts';
import { dayKey } from './time.ts';

export interface Row {
  image: string;
  namespace: string;
  t: TagRecord;
  version: string;
  updated: string; // when the registry last updated the tag
  day: string; // day of updated, in the chosen time zone
  published: string; // fixed tags: day the registry created it, in the chosen zone; moving tags: ""
  search: string; // lowercase "image:tag"
}

export interface EventRow {
  ev: HistoryEvent;
  namespace: string;
  targets: string[];
  version: string;
  ms: number;
  day: string; // day of detectedAt, in the chosen time zone
  search: string;
}

export interface Data {
  tags: TagsFile;
  rows: Row[];
  events: EventRow[]; // newest first
  /** Fixed tags by "image|digest", to show what a moving tag points to. */
  fixedByDigest: Map<string, string[]>;
  options: { images: string[]; namespaces: string[]; versions: string[]; targets: string[]; osBuilds: string[] };
  /** Tag count per image, for search suggestions. */
  tagCounts: Map<string, number>;
  /** Identifies this copy of tags.json (ETag or Last-Modified), to detect updates cheaply. */
  validator: string;
}

const TAGS_URL = 'data/tags.json';

function validatorOf(response: Response): string {
  return response.headers.get('etag') ?? response.headers.get('last-modified') ?? '';
}

/** Asks the server whether tags.json changed, without downloading it. "" if it can't tell. */
export async function currentValidator(): Promise<string> {
  const response = await fetch(TAGS_URL, { method: 'HEAD', cache: 'no-cache', credentials: 'omit' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return validatorOf(response);
}

async function loadJson<T>(url: string, validate: (data: unknown) => T): Promise<{ value: T; validator: string }> {
  const response = await fetch(url, { cache: 'no-cache', credentials: 'omit' });
  if (!response.ok) throw new Error(`Could not load ${url} (HTTP ${response.status}).`);
  return { value: validate(await response.json()), validator: validatorOf(response) };
}

const byVersionDesc = new Intl.Collator('en', { numeric: true }).compare;

export async function loadData(): Promise<Data> {
  const [tagsResult, historyResult] = await Promise.all([
    loadJson<TagsFile>(TAGS_URL, validateTagsFile),
    loadJson<HistoryFile>('data/history.json', validateHistoryFile),
  ]);
  const tags = tagsResult.value;
  const history = historyResult.value;
  const tagCounts = new Map<string, number>();

  const rows: Row[] = [];
  const fixedByDigest = new Map<string, string[]>();
  const tagIndex = new Map<string, Row>();
  const versions = new Set<string>();
  const targets = new Set<string>();
  const osBuilds = new Set<string>();

  for (const repo of tags.repositories) {
    for (const t of repo.tags) {
      const version = tagVersion(t.tag);
      const updated = t.updated;
      const row: Row = {
        image: repo.name,
        namespace: repo.namespace,
        t,
        version,
        updated,
        day: dayKey(Date.parse(updated)),
        published: t.kind === 'fixed' ? dayKey(Date.parse(t.created)) : '',
        search: `${repo.name}:${t.tag}`.toLowerCase(),
      };
      rows.push(row);
      tagCounts.set(repo.name, (tagCounts.get(repo.name) ?? 0) + 1);
      tagIndex.set(`${repo.name}:${t.tag}`, row);
      if (version) {
        versions.add(version);
        versions.add(version.split('.').slice(0, 2).join('.'));
      }
      t.targets.forEach((x) => targets.add(x));
      if (t.osBuild) osBuilds.add(t.osBuild);
      if (t.kind === 'fixed') {
        const key = `${repo.name}|${t.digest}`;
        const list = fixedByDigest.get(key);
        if (list) list.push(t.tag);
        else fixedByDigest.set(key, [t.tag]);
      }
    }
  }
  rows.sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0));

  const events: EventRow[] = history.events
    .map((ev) => {
      const row = tagIndex.get(`${ev.image}:${ev.tag}`);
      const ms = Date.parse(ev.detectedAt);
      return {
        ev,
        namespace: row?.namespace ?? ev.image.split('/').slice(0, -1).join('/'),
        targets: row?.t.targets ?? [],
        version: tagVersion(ev.tag),
        ms,
        day: dayKey(ms),
        search: `${ev.image}:${ev.tag}`.toLowerCase(),
      };
    })
    .reverse();

  return {
    tags,
    rows,
    events,
    fixedByDigest,
    tagCounts,
    validator: tagsResult.validator,
    options: {
      images: tags.repositories.map((r) => r.name),
      namespaces: [...new Set(tags.repositories.map((r) => r.namespace))].sort(),
      versions: [...versions].sort((a, b) => byVersionDesc(b, a)),
      targets: [...targets].sort(),
      osBuilds: [...osBuilds].sort((a, b) => byVersionDesc(b, a)),
    },
  };
}

/** Recomputes every day key after the time zone choice changes (about 30 ms for all tags). */
export function assignDays(data: Data): void {
  for (const r of data.rows) {
    r.day = dayKey(Date.parse(r.updated));
    if (r.published) r.published = dayKey(Date.parse(r.t.created));
  }
  for (const e of data.events) e.day = dayKey(e.ms);
}

// --- Filtering ----------------------------------------------------------------

type Matcher = Filters;

function matcher(f: Filters): Matcher {
  return { ...f, q: f.q.toLowerCase() };
}

function versionMatches(version: string, ver: string): boolean {
  return !ver || version === ver || version.startsWith(`${ver}.`);
}

function osMatches(build: string, os: string): boolean {
  return build === os || build.startsWith(os.endsWith('.') ? os : `${os}.`);
}

function common(m: Matcher, search: string, namespace: string, version: string, targets: string[], day: string): boolean {
  return (
    (!m.q || search.includes(m.q)) &&
    (!m.ns || namespace === m.ns) &&
    versionMatches(version, m.ver) &&
    (!m.win || targets.includes(m.win)) &&
    (!m.from || day >= m.from) &&
    (!m.to || day <= m.to)
  );
}

export function filterRows(rows: Row[], f: Filters): Row[] {
  const m = matcher(f);
  return rows.filter(
    (r) =>
      common(m, r.search, r.namespace, r.version, r.t.targets, r.day) &&
      (!m.os || osMatches(r.t.osBuild, m.os) || (r.t.platforms ?? []).some((p) => osMatches(p.osBuild, m.os))),
  );
}

/** Fixed tags matching the filters, with the date range applied to the day they were published. */
export function filterPublished(rows: Row[], f: Filters): Row[] {
  const m = matcher(f);
  return rows.filter(
    (r) =>
      r.published !== '' &&
      common(m, r.search, r.namespace, r.version, r.t.targets, r.published) &&
      (!m.os || osMatches(r.t.osBuild, m.os)),
  );
}

export function filterEvents(events: EventRow[], f: Filters): EventRow[] {
  const m = matcher(f);
  return events.filter(
    (e) =>
      common(m, e.search, e.namespace, e.version, e.targets, e.day) &&
      (!m.os || osMatches(e.ev.after.osBuild, m.os) || (e.ev.before !== null && osMatches(e.ev.before.osBuild, m.os))),
  );
}
