// Data model and validators shared by the update script, the build and the app.
// Everything read from disk or the network goes through one of these before use.

export const REGISTRY = 'scr.sitecore.com';
export const SOURCE_URL =
  'https://raw.githubusercontent.com/Sitecore/docker-images/master/tags/sitecore-tags.json';

export interface Platform {
  digest: string;
  osBuild: string;
}

export interface TagRecord {
  tag: string;
  /** "moving" tags (e.g. 10.4.1-ltsc2022) are re-pointed over time; "fixed" tags carry an OS build. */
  kind: 'moving' | 'fixed';
  /** The registry's digest; Sitecore's tag list's only when the registry couldn't be checked. */
  digest: string;
  /** Windows OS build, e.g. 10.0.20348.6019. Empty when not applicable. */
  osBuild: string;
  /** Windows targets, e.g. ["ltsc2022"]. Multi-platform tags list several. */
  targets: string[];
  os: string;
  /** When the registry created and last updated the tag, ISO 8601 UTC (the tag list's when `sourceTimes`). */
  created: string;
  updated: string;
  /** true: the registry didn't list this tag, so the times above are Sitecore's tag list's. */
  sourceTimes?: true;
  /** Moving tags: the tag list's update time, when it differs from the registry's. */
  sourceUpdated?: string;
  /** Moving tags only: whether the values were confirmed against the registry. */
  verified?: boolean;
  /** Present only when the source file disagrees with the registry. */
  sourceDigest?: string;
  sourceOsBuild?: string;
  /** Multi-platform moving tags: the per-platform manifests the registry returned. */
  platforms?: Platform[];
  /** Older data files only: now `updated` holds the registry's time. Accepted when reading, not written. */
  registryUpdated?: string;
  /** false: the registry has the tag but Sitecore's tag list doesn't list it yet. */
  inSource?: false;
}

export interface Repository {
  name: string;
  namespace: string;
  tags: TagRecord[];
}

export interface TagsFile {
  schemaVersion: 1;
  generatedAt: string;
  lastFullCheck?: string; // when every moving tag was last inspected (the daily full check)
  source: string;
  registry: string;
  repositories: Repository[];
}

export interface TagState {
  digest: string;
  osBuild: string;
}

export interface HistoryEvent {
  /** When the update workflow noticed the change, ISO 8601 UTC. */
  detectedAt: string;
  image: string;
  tag: string;
  /** null when the tag first appeared. */
  before: TagState | null;
  after: TagState;
  /** The source file's LastUpdateTime for the tag at detection, ISO 8601 UTC. */
  sourceUpdated: string;
}

export interface HistoryFile {
  schemaVersion: 1;
  events: HistoryEvent[];
}

/** Shape of Sitecore's sitecore-tags.json. */
export interface SourceTag {
  Tag: string;
  Digest: string;
  CreatedTime: string;
  LastUpdateTime: string;
  OSVersion: string;
  TargetOS: string;
  Architecture: string;
  OS: string;
}

export interface SourceRepository {
  Name: string;
  Namespace: string;
  Tags: SourceTag[];
}

// ---------------------------------------------------------------------------

export const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const REPO_RE = /^[a-z0-9]+(?:(?:[._-]|__|\/)[a-z0-9]+)*$/;
export const TAG_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
export const OS_BUILD_RE = /^(?:\d+(?:\.\d+){1,3})?$/;
const TARGET_RE = /^[a-z0-9]+$/;
export const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const SOURCE_TIME_RE = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/;
const MAX_TEXT = 256;

export class ValidationError extends Error {}

function fail(path: string, message: string): never {
  throw new ValidationError(`${path}: ${message}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function obj(value: unknown, path: string): Record<string, unknown> {
  if (!isObject(value)) fail(path, 'expected an object');
  return value;
}

function arr(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, 'expected an array');
  return value;
}

function str(value: unknown, path: string, re?: RegExp): string {
  if (typeof value !== 'string') fail(path, 'expected a string');
  if (value.length > MAX_TEXT) fail(path, 'string too long');
  if (re && !re.test(value)) fail(path, `unexpected value ${JSON.stringify(value)}`);
  return value;
}

function iso(value: unknown, path: string): string {
  const s = str(value, path, ISO_RE);
  if (Number.isNaN(Date.parse(s))) fail(path, 'invalid date');
  return s;
}

function noExtraKeys(o: Record<string, unknown>, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(o)) {
    if (!allowed.includes(key)) fail(path, `unexpected property ${JSON.stringify(key)}`);
  }
}

// --- Sitecore source file ---------------------------------------------------

/** Converts the source's "MM/DD/YYYY HH:mm:ss" (UTC) to ISO 8601. */
export function sourceTimeToIso(value: string): string {
  const m = SOURCE_TIME_RE.exec(value);
  if (!m) throw new ValidationError(`unexpected source time ${JSON.stringify(value)}`);
  const [, mm, dd, yyyy, hh, mi, ss] = m;
  const result = `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}Z`;
  if (Number.isNaN(Date.parse(result))) throw new ValidationError(`invalid source time ${value}`);
  return result;
}

export function validateSource(data: unknown): SourceRepository[] {
  const repos = arr(data, '$');
  if (repos.length === 0) fail('$', 'source has no repositories');
  for (const [i, r] of repos.entries()) {
    const p = `$[${i}]`;
    const repo = obj(r, p);
    str(repo.Name, `${p}.Name`, REPO_RE);
    str(repo.Namespace, `${p}.Namespace`, REPO_RE);
    for (const [j, t] of arr(repo.Tags, `${p}.Tags`).entries()) {
      const tp = `${p}.Tags[${j}]`;
      const tag = obj(t, tp);
      str(tag.Tag, `${tp}.Tag`, TAG_RE);
      str(tag.Digest, `${tp}.Digest`, DIGEST_RE);
      sourceTimeToIso(str(tag.CreatedTime, `${tp}.CreatedTime`));
      sourceTimeToIso(str(tag.LastUpdateTime, `${tp}.LastUpdateTime`));
      const osVersion = str(tag.OSVersion, `${tp}.OSVersion`);
      if (osVersion !== 'N/A' && !OS_BUILD_RE.test(osVersion)) fail(`${tp}.OSVersion`, 'unexpected value');
      for (const target of splitTargets(str(tag.TargetOS, `${tp}.TargetOS`))) {
        if (!TARGET_RE.test(target)) fail(`${tp}.TargetOS`, 'unexpected value');
      }
      str(tag.Architecture, `${tp}.Architecture`, /^[a-z0-9]*$/);
      str(tag.OS, `${tp}.OS`, /^[a-z]*$/);
    }
  }
  return repos as SourceRepository[];
}

export function splitTargets(targetOs: string): string[] {
  return targetOs
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// --- Normalized files ---------------------------------------------------------

const TAG_KEYS = [
  'tag', 'kind', 'digest', 'osBuild', 'targets', 'os', 'created', 'updated',
  'verified', 'sourceDigest', 'sourceOsBuild', 'platforms', 'registryUpdated', 'inSource', 'sourceTimes', 'sourceUpdated',
] as const;

function validateState(value: unknown, path: string): TagState {
  const s = obj(value, path);
  noExtraKeys(s, ['digest', 'osBuild'], path);
  str(s.digest, `${path}.digest`, DIGEST_RE);
  str(s.osBuild, `${path}.osBuild`, OS_BUILD_RE);
  return s as unknown as TagState;
}

function validateTag(value: unknown, path: string): TagRecord {
  const t = obj(value, path);
  noExtraKeys(t, TAG_KEYS, path);
  str(t.tag, `${path}.tag`, TAG_RE);
  if (t.kind !== 'moving' && t.kind !== 'fixed') fail(`${path}.kind`, 'expected "moving" or "fixed"');
  str(t.digest, `${path}.digest`, DIGEST_RE);
  str(t.osBuild, `${path}.osBuild`, OS_BUILD_RE);
  arr(t.targets, `${path}.targets`).forEach((x, i) => str(x, `${path}.targets[${i}]`, TARGET_RE));
  str(t.os, `${path}.os`, /^[a-z]*$/);
  iso(t.created, `${path}.created`);
  iso(t.updated, `${path}.updated`);
  if (t.verified !== undefined && typeof t.verified !== 'boolean') fail(`${path}.verified`, 'expected a boolean');
  if (t.sourceDigest !== undefined) str(t.sourceDigest, `${path}.sourceDigest`, DIGEST_RE);
  if (t.sourceOsBuild !== undefined) str(t.sourceOsBuild, `${path}.sourceOsBuild`, OS_BUILD_RE);
  if (t.platforms !== undefined) {
    arr(t.platforms, `${path}.platforms`).forEach((p, i) => validateState(p, `${path}.platforms[${i}]`));
  }
  if (t.registryUpdated !== undefined) iso(t.registryUpdated, `${path}.registryUpdated`);
  if (t.inSource !== undefined && t.inSource !== false) fail(`${path}.inSource`, 'expected false when present');
  if (t.sourceTimes !== undefined && t.sourceTimes !== true) fail(`${path}.sourceTimes`, 'expected true when present');
  if (t.sourceUpdated !== undefined) iso(t.sourceUpdated, `${path}.sourceUpdated`);
  return t as unknown as TagRecord;
}

export function validateTagsFile(data: unknown): TagsFile {
  const f = obj(data, '$');
  noExtraKeys(f, ['schemaVersion', 'generatedAt', 'lastFullCheck', 'source', 'registry', 'repositories'], '$');
  if (f.schemaVersion !== 1) fail('$.schemaVersion', 'unsupported schema version');
  iso(f.generatedAt, '$.generatedAt');
  if (f.lastFullCheck !== undefined) iso(f.lastFullCheck, '$.lastFullCheck');
  str(f.source, '$.source');
  str(f.registry, '$.registry');
  const names = new Set<string>();
  arr(f.repositories, '$.repositories').forEach((r, i) => {
    const p = `$.repositories[${i}]`;
    const repo = obj(r, p);
    noExtraKeys(repo, ['name', 'namespace', 'tags'], p);
    const name = str(repo.name, `${p}.name`, REPO_RE);
    if (names.has(name)) fail(`${p}.name`, 'duplicate repository');
    names.add(name);
    str(repo.namespace, `${p}.namespace`, REPO_RE);
    const tags = new Set<string>();
    arr(repo.tags, `${p}.tags`).forEach((t, j) => {
      const tag = validateTag(t, `${p}.tags[${j}]`);
      if (tags.has(tag.tag)) fail(`${p}.tags[${j}]`, 'duplicate tag');
      tags.add(tag.tag);
    });
  });
  return f as unknown as TagsFile;
}

export function validateHistoryFile(data: unknown): HistoryFile {
  const f = obj(data, '$');
  noExtraKeys(f, ['schemaVersion', 'events'], '$');
  if (f.schemaVersion !== 1) fail('$.schemaVersion', 'unsupported schema version');
  let previous = '';
  arr(f.events, '$.events').forEach((e, i) => {
    const p = `$.events[${i}]`;
    const ev = obj(e, p);
    noExtraKeys(ev, ['detectedAt', 'image', 'tag', 'before', 'after', 'sourceUpdated'], p);
    const detectedAt = iso(ev.detectedAt, `${p}.detectedAt`);
    if (detectedAt < previous) fail(`${p}.detectedAt`, 'events must be in chronological order');
    previous = detectedAt;
    str(ev.image, `${p}.image`, REPO_RE);
    str(ev.tag, `${p}.tag`, TAG_RE);
    if (ev.before !== null) validateState(ev.before, `${p}.before`);
    validateState(ev.after, `${p}.after`);
    iso(ev.sourceUpdated, `${p}.sourceUpdated`);
  });
  return f as unknown as HistoryFile;
}

// --- Tag helpers --------------------------------------------------------------

const WINDOWS_BUILD_IN_TAG = /(?:^|[.-])10\.0\.\d{5}\.\d+(?:$|[.-])/;

/** Fixed tags embed the Windows OS build (…-10.0.20348.6019-ltsc2022); moving tags do not. */
export function isMovingTag(tag: string): boolean {
  return !WINDOWS_BUILD_IN_TAG.test(tag);
}

/** The leading version of a tag: "10.4.1" for both 10.4.1-ltsc2022 and 10.4.1.010270.1234-…; "" if none. */
export function tagVersion(tag: string): string {
  const m = /^(\d+\.\d+(?:\.\d+)?)(?=$|[.-])/.exec(tag);
  return m?.[1] ?? '';
}
