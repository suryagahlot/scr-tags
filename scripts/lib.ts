// Pure functions used by update-data.ts. No I/O here, so they are easy to test.

import {
  DIGEST_RE,
  TAG_RE,
  REGISTRY,
  SOURCE_URL,
  isMovingTag,
  sourceTimeToIso,
  splitTargets,
  type HistoryEvent,
  type Platform,
  type Repository,
  type SourceRepository,
  type TagRecord,
  type TagsFile,
  type TagState,
} from '../src/shared/schema.ts';

const compare = new Intl.Collator('en', { numeric: true }).compare;

/** Turns the validated source into sorted, de-duplicated repositories (source values only). */
export function normalize(source: SourceRepository[]): Repository[] {
  const repos = new Map<string, { namespace: string; tags: Map<string, TagRecord> }>();
  for (const r of source) {
    let repo = repos.get(r.Name);
    if (!repo) {
      repo = { namespace: r.Namespace, tags: new Map() };
      repos.set(r.Name, repo);
    }
    for (const t of r.Tags) {
      const osBuild = t.OSVersion === 'N/A' ? '' : t.OSVersion;
      const record: TagRecord = {
        tag: t.Tag,
        kind: isMovingTag(t.Tag) ? 'moving' : 'fixed',
        digest: t.Digest,
        osBuild,
        targets: splitTargets(t.TargetOS),
        os: t.OS,
        created: sourceTimeToIso(t.CreatedTime),
        updated: sourceTimeToIso(t.LastUpdateTime),
      };
      // The source occasionally lists a tag twice; keep the most recently updated entry.
      const existing = repo.tags.get(t.Tag);
      if (!existing || existing.updated < record.updated) repo.tags.set(t.Tag, record);
    }
  }
  return [...repos.entries()]
    .sort(([a], [b]) => compare(a, b))
    .map(([name, repo]) => ({
      name,
      namespace: repo.namespace,
      tags: [...repo.tags.values()].sort((a, b) => compare(a.tag, b.tag)),
    }));
}

export type RegistryResult =
  | { kind: 'single'; digest: string; osBuild: string }
  | { kind: 'list'; platforms: Platform[] };

/** Parses the output of `docker manifest inspect --verbose`. */
export function parseManifestInspect(output: string): RegistryResult {
  const data: unknown = JSON.parse(output);
  const descriptor = (entry: unknown): Platform => {
    const d = (entry as { Descriptor?: { digest?: unknown; platform?: Record<string, unknown> } })?.Descriptor;
    const digest = d?.digest;
    const osBuild = d?.platform?.['os.version'] ?? '';
    if (typeof digest !== 'string' || !DIGEST_RE.test(digest)) throw new Error('missing or invalid digest');
    if (typeof osBuild !== 'string' || !/^(?:\d+(?:\.\d+){1,3})?$/.test(osBuild)) {
      throw new Error('invalid os.version');
    }
    return { digest, osBuild };
  };
  if (Array.isArray(data)) {
    const platforms = data.map(descriptor).sort((a, b) => compare(a.osBuild, b.osBuild));
    if (platforms.length === 0) throw new Error('empty manifest list');
    return { kind: 'list', platforms };
  }
  return { kind: 'single', ...descriptor(data) };
}

// --- Registry tag listing (ACR's /acr/v1/<repo>/_tags API) ---------------------------

/** One tag as the registry lists it. */
export interface Listed {
  digest: string;
  created: string; // ISO 8601 UTC, whole seconds
  updated: string;
}

const ACR_TIME_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?Z$/;

function acrTime(value: unknown): string {
  const m = typeof value === 'string' ? ACR_TIME_RE.exec(value) : null;
  if (!m || Number.isNaN(Date.parse(`${m[1]}Z`))) throw new Error(`invalid registry time ${JSON.stringify(value)}`);
  return `${m[1]}Z`;
}

/** Validates one page of the registry's tag listing. */
export function parseAcrTags(data: unknown): Map<string, Listed> {
  const tags = (data as { tags?: unknown })?.tags;
  if (!Array.isArray(tags)) throw new Error('registry listing has no tags array');
  const out = new Map<string, Listed>();
  for (const t of tags) {
    const { name, digest, createdTime, lastUpdateTime } = (t ?? {}) as Record<string, unknown>;
    if (typeof name !== 'string' || !TAG_RE.test(name)) throw new Error(`invalid tag name ${JSON.stringify(name)}`);
    if (typeof digest !== 'string' || !DIGEST_RE.test(digest)) throw new Error(`invalid digest for ${name}`);
    out.set(name, { digest, created: acrTime(createdTime), updated: acrTime(lastUpdateTime) });
  }
  return out;
}

/** A tag the registry has but Sitecore's file doesn't list yet. */
export function registryOnlyRecord(tag: string, listed: Listed): TagRecord {
  const build = /(?:^|[.-])(10\.0\.\d{5}\.\d+)(?:$|[.-])/.exec(tag)?.[1] ?? '';
  const target = /(?:^|-)(ltsc\d{4}|1809)(?:$|-)/.exec(tag)?.[1];
  return {
    tag,
    kind: isMovingTag(tag) ? 'moving' : 'fixed',
    digest: listed.digest,
    osBuild: build,
    targets: target ? [target] : [],
    os: '',
    created: listed.created,
    updated: listed.updated,
    inSource: false,
  };
}

/** Adds registry-only tags to each repository (listings missing for a repository are skipped). */
export function addRegistryOnly(repos: Repository[], listings: Map<string, Map<string, Listed>>): void {
  for (const repo of repos) {
    const listed = listings.get(repo.name);
    if (!listed) continue;
    const known = new Set(repo.tags.map((t) => t.tag));
    let added = false;
    for (const [tag, l] of listed) {
      if (known.has(tag)) continue;
      repo.tags.push(registryOnlyRecord(tag, l));
      added = true;
    }
    if (added) repo.tags.sort((a, b) => compare(a.tag, b.tag));
  }
}

/**
 * Makes the registry the source of a tag's times, and of a fixed tag's digest: scr.sitecore.com
 * is what `docker pull` uses, and Sitecore's tag list can lag it. The list's own update time is
 * kept as `sourceUpdated` for moving tags (history shows it). Without a listing for the tag
 * (the listing failed, or the registry no longer has it) the list's times stay, flagged.
 */
export function applyListing(record: TagRecord, listed: Listed | undefined): TagRecord {
  if (!listed) return record.inSource === false ? record : { ...record, sourceTimes: true };
  const out: TagRecord = { ...record, created: listed.created, updated: listed.updated };
  if (record.inSource === false) return out;
  if (record.kind === 'moving' && record.updated !== listed.updated) out.sourceUpdated = record.updated;
  if (record.kind === 'fixed' && record.digest !== listed.digest) {
    out.digest = listed.digest;
    out.sourceDigest = record.digest;
  }
  return out;
}

/**
 * Whether a moving tag needs a `docker manifest inspect` this run. The fast mode only
 * inspects tags whose listed digest moved; the full mode inspects every moving tag.
 */
export function needsInspect(full: boolean, previous: TagRecord | undefined, listed: Listed | undefined): boolean {
  if (full || !previous?.verified) return true;
  if (!listed) return false; // listing failed: keep the last verified values
  return listed.digest !== previous.digest;
}

/**
 * Applies the registry's answer to a moving tag built from the source.
 * `result` is the docker inspection (if one ran), `listed` the registry's listing.
 * Without an inspection the previously verified values are kept, so a skipped or failed
 * check never looks like the tag moving back to a stale source value.
 */
export function applyRegistry(
  record: TagRecord,
  result: RegistryResult | undefined,
  previous: TagRecord | undefined,
  listed?: Listed,
): TagRecord {
  const sourceDigest = record.digest;
  const sourceOsBuild = record.osBuild;
  const fromSource = record.inSource !== false;
  const out: TagRecord = { ...record };

  // Multi-platform tag: the digest is the list's own (from the listing), plus its platforms.
  const platforms = result?.kind === 'list' ? result.platforms : !result && previous?.verified ? previous.platforms : undefined;
  if (platforms) {
    out.verified = true;
    out.platforms = platforms;
    out.digest = listed?.digest ?? (result ? sourceDigest : previous?.digest ?? sourceDigest);
    if (fromSource && out.digest !== sourceDigest) out.sourceDigest = sourceDigest;
    return out;
  }

  let registry: TagState | undefined;
  if (result?.kind === 'single') registry = result;
  else if (previous?.verified) registry = { digest: previous.digest, osBuild: previous.osBuild };

  if (!registry) {
    out.verified = false;
    return out;
  }
  out.verified = true;
  out.digest = registry.digest;
  out.osBuild = registry.osBuild;
  if (fromSource && sourceDigest !== registry.digest) out.sourceDigest = sourceDigest;
  if (fromSource && sourceOsBuild !== registry.osBuild) out.sourceOsBuild = sourceOsBuild;
  return out;
}

/** Tags whose history is tracked: single-platform moving tags (multi-platform lists are covered by them). */
export function isTracked(t: TagRecord): boolean {
  return t.kind === 'moving' && !t.platforms;
}

/** Compares two snapshots and returns one event per tracked tag that moved or appeared. */
export function computeEvents(previous: TagsFile | null, next: Repository[], detectedAt: string): HistoryEvent[] {
  if (!previous) return []; // first run: baseline only
  const before = new Map<string, TagRecord>();
  for (const r of previous.repositories) for (const t of r.tags) before.set(`${r.name}:${t.tag}`, t);

  const events: HistoryEvent[] = [];
  for (const r of next) {
    for (const t of r.tags) {
      if (!isTracked(t)) continue;
      const prev = before.get(`${r.name}:${t.tag}`);
      const after = { digest: t.digest, osBuild: t.osBuild };
      if (prev && prev.digest === t.digest && prev.osBuild === t.osBuild) continue;
      // A tag that appeared but couldn't be verified (e.g. listed but no longer pullable) isn't news.
      if (!prev && t.verified === false) continue;
      events.push({
        detectedAt,
        image: r.name,
        tag: t.tag,
        before: prev ? { digest: prev.digest, osBuild: prev.osBuild } : null,
        after,
        sourceUpdated: t.sourceUpdated ?? t.updated,
      });
    }
  }
  return events;
}

export function buildTagsFile(repositories: Repository[], generatedAt: string, lastFullCheck?: string): TagsFile {
  return { schemaVersion: 1, generatedAt, ...(lastFullCheck ? { lastFullCheck } : {}), source: SOURCE_URL, registry: REGISTRY, repositories };
}

/**
 * MODE=auto (scheduled runs): a full check is due once a day, in the 04:00 UTC hour, when the last
 * one is over 20 hours old (or unknown). Any of that hour's runs can do it, so one being skipped or
 * replaced in the queue doesn't skip the day, and a failing full check is retried only within that hour.
 */
export function fullCheckDue(lastFullCheck: string | undefined, now: Date): boolean {
  if (now.getUTCHours() !== 4) return false;
  if (!lastFullCheck) return true;
  return now.getTime() - Date.parse(lastFullCheck) > 20 * 60 * 60 * 1000;
}

/** JSON with one tag (or event) per line: compact to serve, readable in git diffs. */
export function formatTagsFile(file: TagsFile): string {
  const repos = file.repositories.map((r) => {
    const tags = r.tags.map((t) => `    ${JSON.stringify(t)}`).join(',\n');
    return `  {"name":${JSON.stringify(r.name)},"namespace":${JSON.stringify(r.namespace)},"tags":[\n${tags}\n  ]}`;
  });
  const { repositories: _omit, ...head } = file;
  const headJson = JSON.stringify(head).slice(0, -1);
  return `${headJson},"repositories":[\n${repos.join(',\n')}\n]}\n`;
}

export function formatHistoryFile(events: HistoryEvent[]): string {
  if (events.length === 0) return '{"schemaVersion":1,"events":[]}\n';
  return `{"schemaVersion":1,"events":[\n${events.map((e) => `  ${JSON.stringify(e)}`).join(',\n')}\n]}\n`;
}
