// Builds data/tags.json and data/history.json from Sitecore's tag file and the registry.
// Files are only rewritten when the data changed.
//
//   MODE=fast (default)  List every image's tags from the registry (a token and a listing request
//                        per image, well under a minute in all) and run `docker manifest inspect` on
//                        moving tags whose digest moved, and on tags not verified yet.
//   MODE=full            `docker manifest inspect` every moving tag (~7,000; ~10-15 min).
//   MODE=auto            What the 5-minute schedule uses: fast, or full once a day (fullCheckDue()).
//                        The time of the last full check is kept in tags.json (lastFullCheck).
//
// On HTTP 429 new requests wait as Retry-After asks (default 30 s, 1 s-2 min). Over 10 min of
// pauses, or too many failures, stops the run early without writing anything.
//
// Other environment:
//   CONCURRENCY=16   parallel registry requests / docker calls
//   SKIP_VERIFY=1    local development only: trust Sitecore's file, skip the registry

import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import {
  REGISTRY,
  SOURCE_URL,
  validateHistoryFile,
  validateSource,
  validateTagsFile,
  type HistoryFile,
  type TagRecord,
  type TagsFile,
} from '../src/shared/schema.ts';
import {
  addRegistryOnly,
  applyListing,
  applyRegistry,
  buildTagsFile,
  computeEvents,
  formatHistoryFile,
  fullCheckDue,
  formatTagsFile,
  needsInspect,
  normalize,
  parseAcrTags,
  parseManifestInspect,
  type Listed,
  type RegistryResult,
} from './lib.ts';

const TAGS_PATH = 'data/tags.json';
const HISTORY_PATH = 'data/history.json';
const MAX_SOURCE_BYTES = 64 * 1024 * 1024;
const MAX_FAILURE_RATIO = 0.05;
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 16);
const SKIP_VERIFY = process.env.SKIP_VERIFY === '1';
// Identifies these requests to the registry. In GitHub Actions it names the repository the run
// belongs to, so a fork that turns on updates names itself, not this repository.
const USER_AGENT = process.env.GITHUB_REPOSITORY
  ? `scr-tags/1.0 (+${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${process.env.GITHUB_REPOSITORY})`
  : 'scr-tags/1.0 (local run)';
const DEFAULT_PAUSE_MS = 30_000;
const MAX_PAUSE_MS = 120_000;
const PAUSE_BUDGET_MS = 10 * 60_000;

const run = promisify(execFile);

async function fetchSource(): Promise<unknown> {
  const response = await fetch(SOURCE_URL, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`source fetch failed: HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > MAX_SOURCE_BYTES) throw new Error('source file is unexpectedly large');
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}

function readJson(path: string): unknown {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Thrown when the registry asks us to slow down; new requests wait until `pausedUntil`. */
class RateLimited extends Error {}
/** Stops the whole run (not just one item): nothing is written. */
class RunAborted extends Error {}
let pausedUntil = 0;
let pausedTotal = 0;

/** Pauses new requests after an HTTP 429. Retry-After is whole seconds or an HTTP date. */
function rateLimited(retryAfter: string | null): RateLimited {
  const value = retryAfter?.trim() ?? '';
  const date = Date.parse(value);
  let ms = /^\d+$/.test(value) ? Number(value) * 1000 : /[a-z]/i.test(value) && Number.isFinite(date) ? date - Date.now() : DEFAULT_PAUSE_MS;
  ms = Math.min(MAX_PAUSE_MS, Math.max(1000, ms));
  const until = Date.now() + ms;
  // Several workers hit the limit at once: extend (and log) only for a meaningfully later time.
  if (until > pausedUntil + 1000) {
    pausedTotal += until - Math.max(pausedUntil, Date.now());
    pausedUntil = until;
    console.warn(`registry rate limit (HTTP 429): pausing new requests for ${Math.round(ms / 1000)} s`);
  }
  return new RateLimited('HTTP 429 (rate limited)');
}

async function waitIfPaused(): Promise<void> {
  if (pausedTotal > PAUSE_BUDGET_MS) {
    throw new RunAborted(`registry kept rate limiting (over ${PAUSE_BUDGET_MS / 60_000} min of pauses); not writing data.`);
  }
  while (pausedUntil > Date.now()) await sleep(pausedUntil - Date.now());
}

/** Up to 3 attempts. A rate limit doesn't use one up (up to 5 times): the pause is the wait. */
async function retry<T>(what: string, fn: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  let pauses = 0;
  for (let attempt = 1; attempt <= 3; attempt++) {
    await waitIfPaused();
    try {
      return await fn();
    } catch (error) {
      if (error instanceof RunAborted) throw error;
      lastError = error;
      if (error instanceof RateLimited && pauses++ < 5) {
        attempt--;
        continue;
      }
      if (attempt < 3) await sleep(2000 * attempt);
    }
  }
  throw new Error(`${what}: ${lastError instanceof Error ? lastError.message.split('\n')[0] : lastError}`);
}

/** All tags of one image, from the registry's listing API (anonymous pull token). */
async function listTags(image: string): Promise<Map<string, Listed>> {
  return retry(`list ${image}`, async () => {
    const tokenUrl = `https://${REGISTRY}/oauth2/token?service=${REGISTRY}&scope=repository:${image}:pull`;
    const tokenResponse = await fetch(tokenUrl, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(30_000) });
    if (tokenResponse.status === 429) throw rateLimited(tokenResponse.headers.get('retry-after'));
    if (!tokenResponse.ok) throw new Error(`token HTTP ${tokenResponse.status}`);
    const token = ((await tokenResponse.json()) as { access_token?: unknown }).access_token;
    if (typeof token !== 'string' || token.length === 0) throw new Error('no token');

    const all = new Map<string, Listed>();
    let path: string | null = `/acr/v1/${image}/_tags?n=1000&orderby=timedesc`;
    for (let page = 0; path && page < 20; page++) {
      const response: Response = await fetch(`https://${REGISTRY}${path}`, {
        headers: { Authorization: `Bearer ${token}`, 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 429) throw rateLimited(response.headers.get('retry-after'));
      if (!response.ok) throw new Error(`listing HTTP ${response.status}`);
      for (const [tag, listed] of parseAcrTags(await response.json())) all.set(tag, listed);
      // Pagination: Link: </acr/v1/...&last=...>; rel="next" (same registry only)
      const next = /<(\/acr\/v1\/[^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '')?.[1];
      path = next ?? null;
    }
    return all;
  });
}

async function inspect(image: string, tag: string): Promise<RegistryResult> {
  const ref = `${REGISTRY}/${image}:${tag}`;
  return retry(ref, async () => {
    try {
      const { stdout } = await run('docker', ['manifest', 'inspect', '--verbose', ref], {
        timeout: 60_000,
        maxBuffer: 32 * 1024 * 1024,
      });
      return parseManifestInspect(stdout);
    } catch (error) {
      // docker reports a rate limit as "toomanyrequests" / "429 Too Many Requests", without Retry-After.
      if (/toomanyrequests|429 too many requests/i.test(error instanceof Error ? error.message : String(error))) throw rateLimited(null);
      throw error;
    }
  });
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, limit) }, worker));
  return results;
}

async function main(): Promise<void> {
  const startedAt = new Date();
  const now = startedAt.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const prevRaw = readJson(TAGS_PATH);
  const previous: TagsFile | null = prevRaw === null ? null : validateTagsFile(prevRaw);
  const mode = process.env.MODE ?? 'fast';
  const FULL = !SKIP_VERIFY && (mode === 'full' || (mode === 'auto' && fullCheckDue(previous?.lastFullCheck, startedAt)));
  console.log(`Mode: ${SKIP_VERIFY ? 'source only (SKIP_VERIFY=1)' : FULL ? 'full' : 'fast'}${mode === 'auto' ? ' (auto)' : ''}`);

  const source = validateSource(await fetchSource());
  const historyRaw = readJson(HISTORY_PATH);
  const history: HistoryFile = historyRaw === null ? { schemaVersion: 1, events: [] } : validateHistoryFile(historyRaw);

  const repositories = normalize(source);
  const prevTags = new Map<string, TagRecord>();
  for (const r of previous?.repositories ?? []) for (const t of r.tags) prevTags.set(`${r.name}:${t.tag}`, t);

  if (!SKIP_VERIFY) {
    // 1. What the registry lists right now, per image.
    let listFailures = 0;
    const listings = new Map<string, Map<string, Listed>>();
    await mapLimit(repositories, CONCURRENCY, async (repo) => {
      try {
        listings.set(repo.name, await listTags(repo.name));
      } catch (error) {
        if (error instanceof RunAborted) throw error;
        listFailures++;
        console.warn(`listing failed: ${error instanceof Error ? error.message : error}`);
        // Stop as soon as the run can't succeed, rather than at the end of the phase.
        if (listFailures > repositories.length * MAX_FAILURE_RATIO) {
          throw new RunAborted(`over ${listFailures - 1} of ${repositories.length} registry listings failed; not writing data.`);
        }
      }
    });
    addRegistryOnly(repositories, listings);
    // Times (and fixed tags' digests) come from the registry for every tag it lists.
    for (const repo of repositories) repo.tags = repo.tags.map((t) => applyListing(t, listings.get(repo.name)?.get(t.tag)));

    // 2. Inspect the moving tags that need it.
    const moving = repositories.flatMap((repo) =>
      repo.tags.map((tag, index) => ({ repo, index, tag })).filter((x) => x.tag.kind === 'moving'),
    );
    const todo = moving.filter(({ repo, tag }) =>
      needsInspect(FULL, prevTags.get(`${repo.name}:${tag.tag}`), listings.get(repo.name)?.get(tag.tag)),
    );
    console.log(`${repositories.length} images, ${moving.length} moving tags, ${todo.length} to inspect.`);
    // Only failures of tags that passed before count towards aborting: a few listed tags have
    // never been pullable, are retried every run and stay "not verified"; they mustn't block
    // a quiet run that has little else to check.
    const wasVerified = (item: (typeof moving)[number]) => prevTags.get(`${item.repo.name}:${item.tag.tag}`)?.verified === true;
    const checked = todo.filter(wasVerified).length;
    let failures = 0;
    let done = 0;
    const results = new Map<(typeof moving)[number], RegistryResult>();
    await mapLimit(todo, CONCURRENCY, async (item) => {
      try {
        results.set(item, await inspect(item.repo.name, item.tag.tag));
      } catch (error) {
        if (error instanceof RunAborted) throw error;
        if (wasVerified(item)) failures++;
        console.warn(`inspect failed: ${error instanceof Error ? error.message : error}`);
        if (checked > 20 && failures > checked * MAX_FAILURE_RATIO) {
          throw new RunAborted(`over ${failures - 1} of ${checked} checks of previously verified tags failed; not writing data.`);
        }
      } finally {
        if (++done % 500 === 0) console.log(`  inspected ${done}/${todo.length}`);
      }
    });
    if (checked > 20 && failures > checked * MAX_FAILURE_RATIO) {
      throw new Error(`${failures} of ${checked} checks of previously verified tags failed; not writing data.`);
    }
    for (const item of moving) {
      const { repo, index, tag } = item;
      const key = `${repo.name}:${tag.tag}`;
      repo.tags[index] = applyRegistry(tag, results.get(item), prevTags.get(key), listings.get(repo.name)?.get(tag.tag));
    }
  } else {
    console.warn('Registry checks skipped. Do not commit this data.');
    for (const repo of repositories) repo.tags = repo.tags.map((t) => applyListing(t, undefined));
  }

  const events = computeEvents(previous, repositories, now);
  // A full check always writes, to record when it ran (lastFullCheck).
  const lastFullCheck = FULL ? now : previous?.lastFullCheck;
  const unchanged =
    !FULL && previous !== null && events.length === 0 && JSON.stringify(previous.repositories) === JSON.stringify(repositories);
  if (unchanged) {
    console.log('No changes.');
    return;
  }

  // Validate exactly what will be written.
  const tagsFile = validateTagsFile(buildTagsFile(repositories, now, lastFullCheck));
  const historyFile = validateHistoryFile({ schemaVersion: 1, events: [...history.events, ...events] });
  writeFileSync(TAGS_PATH, formatTagsFile(tagsFile));
  writeFileSync(HISTORY_PATH, formatHistoryFile(historyFile.events));
  const all = repositories.flatMap((r) => r.tags);
  console.log(
    `Wrote data: ${events.length} new history events; ${all.filter((t) => t.sourceDigest).length} tags where Sitecore's tag list lags the registry; ` +
      `${all.filter((t) => t.inSource === false).length} tags not in the tag list; ` +
      `${all.filter((t) => t.sourceTimes).length} tags with the tag list's times (not listed by the registry).`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
