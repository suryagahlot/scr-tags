import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addRegistryOnly,
  applyListing,
  applyRegistry,
  buildTagsFile,
  fullCheckDue,
  computeEvents,
  formatHistoryFile,
  formatTagsFile,
  needsInspect,
  normalize,
  parseAcrTags,
  parseManifestInspect,
} from '../scripts/lib.ts';
import {
  isMovingTag,
  sourceTimeToIso,
  tagVersion,
  validateHistoryFile,
  validateSource,
  validateTagsFile,
  type SourceRepository,
} from '../src/shared/schema.ts';

const D1 = `sha256:${'1'.repeat(64)}`;
const D2 = `sha256:${'2'.repeat(64)}`;
const D3 = `sha256:${'3'.repeat(64)}`;

function source(moving: string, fixed: string[]): SourceRepository[] {
  const tag = (Tag: string, Digest: string, OSVersion: string) => ({
    Tag, Digest, OSVersion, CreatedTime: '12/01/2026 10:00:00', LastUpdateTime: '12/11/2026 17:03:35',
    TargetOS: 'ltsc2022', Architecture: 'amd64', OS: 'windows',
  });
  return [{
    Name: 'sxp/sitecore-xp1-cm',
    Namespace: 'sxp',
    Tags: [
      tag('10.4.1-ltsc2022', moving, '10.0.20348.6019'),
      ...fixed.map((d, i) => tag(`10.4.1.010270.${i}-10.0.20348.60${i}-ltsc2022`, d, `10.0.20348.60${i}`)),
    ],
  }];
}

test('classifies tags and versions', () => {
  assert.equal(isMovingTag('10.4.1-ltsc2022'), true);
  assert.equal(isMovingTag('10.4'), true);
  assert.equal(isMovingTag('10.4.1.010270.1234-10.0.20348.6019-ltsc2022'), false);
  assert.equal(tagVersion('10.4.1.010270.1234-10.0.20348.6019-ltsc2022'), '10.4.1');
  assert.equal(tagVersion('10.4-ltsc2022'), '10.4');
  assert.equal(tagVersion('latest'), '');
});

test('source times are read as UTC', () => {
  assert.equal(sourceTimeToIso('12/11/2026 17:03:35'), '2026-12-11T17:03:35Z');
  assert.throws(() => sourceTimeToIso('2026-12-11'));
});

test('rejects malformed source data', () => {
  assert.throws(() => validateSource({}));
  const bad = source(D1, []);
  (bad[0]!.Tags[0] as { Digest: string }).Digest = 'sha256:nothex';
  assert.throws(() => validateSource(bad));
  assert.doesNotThrow(() => validateSource(source(D1, [D2])));
});

test('parses docker manifest inspect output', () => {
  const single = { Descriptor: { digest: D1, platform: { os: 'windows', 'os.version': '10.0.20348.6019' } } };
  assert.deepEqual(parseManifestInspect(JSON.stringify(single)), { kind: 'single', digest: D1, osBuild: '10.0.20348.6019' });
  const list = [single, { Descriptor: { digest: D2, platform: { 'os.version': '10.0.17763.9625' } } }];
  const parsed = parseManifestInspect(JSON.stringify(list));
  assert.equal(parsed.kind, 'list');
  assert.throws(() => parseManifestInspect('{"Descriptor":{"digest":"x"}}'));
});

test('registry value wins over a lagging source and is kept on failure', () => {
  const [repo] = normalize(validateSource(source(D1, [D1])));
  const moving = repo!.tags.find((t) => t.kind === 'moving')!;
  const verified = applyRegistry(moving, { kind: 'single', digest: D2, osBuild: '10.0.20348.6020' }, undefined);
  assert.equal(verified.digest, D2);
  assert.equal(verified.sourceDigest, D1);
  assert.equal(verified.verified, true);
  // Registry unreachable on the next run: keep the last verified value, don't fall back to the stale source.
  const kept = applyRegistry(moving, undefined, verified);
  assert.equal(kept.digest, D2);
  assert.equal(applyRegistry(moving, undefined, undefined).verified, false);
});

test('records every change, including several on the same day', () => {
  const run = (digest: string, at: string, prev: ReturnType<typeof buildTagsFile> | null) => {
    const repos = normalize(validateSource(source(digest, [D1, D2, D3])));
    const events = computeEvents(prev, repos, at);
    return { file: buildTagsFile(repos, at), events };
  };
  const first = run(D1, '2026-12-11T08:00:00Z', null);
  assert.equal(first.events.length, 0, 'first run is a baseline');
  const second = run(D2, '2026-12-11T12:00:00Z', first.file);
  const third = run(D3, '2026-12-11T16:00:00Z', second.file);
  const fourth = run(D3, '2026-12-11T20:00:00Z', third.file);
  assert.equal(second.events.length, 1);
  assert.equal(third.events.length, 1);
  assert.equal(fourth.events.length, 0);
  assert.deepEqual(third.events[0]!.before, { digest: D2, osBuild: '10.0.20348.6019' });
  assert.deepEqual(third.events[0]!.after, { digest: D3, osBuild: '10.0.20348.6019' });

  const history = [...second.events, ...third.events];
  assert.deepEqual(validateHistoryFile(JSON.parse(formatHistoryFile(history))).events, history);
  assert.deepEqual(validateTagsFile(JSON.parse(formatTagsFile(third.file))), third.file);
});

test('history must be chronological', () => {
  const ev = (detectedAt: string) => ({
    detectedAt, image: 'sxp/sitecore-xp1-cm', tag: '10.4.1-ltsc2022', before: null,
    after: { digest: D1, osBuild: '' }, sourceUpdated: detectedAt,
  });
  assert.throws(() => validateHistoryFile({ schemaVersion: 1, events: [ev('2026-12-11T12:00:00Z'), ev('2026-12-11T08:00:00Z')] }));
});

test('parses the registry tag listing', () => {
  const listed = parseAcrTags({
    tags: [{ name: '10.4.1-ltsc2022', digest: D2, createdTime: '2024-06-07T02:24:08.4503479Z', lastUpdateTime: '2026-12-11T20:24:47.6487875Z' }],
  });
  assert.deepEqual(listed.get('10.4.1-ltsc2022'), { digest: D2, created: '2024-06-07T02:24:08Z', updated: '2026-12-11T20:24:47Z' });
  assert.throws(() => parseAcrTags({ tags: [{ name: 'x', digest: 'nope', createdTime: '', lastUpdateTime: '' }] }));
  assert.throws(() => parseAcrTags({}));
});

test('fast mode inspects only tags whose listed digest moved', () => {
  const [repo] = normalize(validateSource(source(D1, [])));
  const prev = applyRegistry(repo!.tags[0]!, { kind: 'single', digest: D1, osBuild: '10.0.20348.6019' }, undefined);
  const same = { digest: D1, created: '2026-12-01T10:00:00Z', updated: '2026-12-11T17:00:00Z' };
  const moved = { ...same, digest: D2 };
  assert.equal(needsInspect(false, prev, same), false);
  assert.equal(needsInspect(false, prev, moved), true);
  assert.equal(needsInspect(false, prev, undefined), false, 'listing failed: keep last verified values');
  assert.equal(needsInspect(false, undefined, same), true);
  assert.equal(needsInspect(true, prev, same), true);
  // Skipped inspection keeps the verified values.
  const kept = applyRegistry(repo!.tags[0]!, undefined, prev, same);
  assert.equal(kept.digest, D1);
  assert.equal(kept.osBuild, '10.0.20348.6019');
});

test('times, and fixed tags\' digests, come from the registry listing', () => {
  const [repo] = normalize(validateSource(source(D1, [])));
  const moving = repo!.tags[0]!;
  const listed = { digest: D2, created: '2024-06-07T02:24:08Z', updated: '2026-12-11T20:24:47Z' };
  const m = applyListing(moving, listed);
  assert.equal(m.created, '2024-06-07T02:24:08Z');
  assert.equal(m.updated, '2026-12-11T20:24:47Z');
  assert.equal(m.sourceUpdated, moving.updated, 'the tag list\'s time is kept for history');
  assert.equal(m.digest, moving.digest, 'moving tags get their digest from the registry check, not here');

  const fixed = { ...moving, tag: '10.4.1.012149.2556-10.0.20348.6019-ltsc2022', kind: 'fixed' as const };
  const f = applyListing(fixed, listed);
  assert.equal(f.digest, D2);
  assert.equal(f.sourceDigest, D1);
  assert.equal(f.sourceUpdated, undefined);

  const unlisted = applyListing(fixed, undefined);
  assert.equal(unlisted.sourceTimes, true);
  assert.equal(unlisted.created, fixed.created);
  assert.doesNotThrow(() => validateTagsFile(buildTagsFile([{ ...repo!, tags: [m, f] }], '2026-12-11T20:05:00Z')));
});

test('multi-platform tags take the list digest from the registry listing', () => {
  const [repo] = normalize(validateSource(source(D1, [])));
  const listed = { digest: D3, created: '2026-12-01T10:00:00Z', updated: '2026-12-11T17:00:00Z' };
  const out = applyRegistry(repo!.tags[0]!, { kind: 'list', platforms: [{ digest: D2, osBuild: '10.0.20348.6019' }] }, undefined, listed);
  assert.equal(out.digest, D3);
  assert.equal(out.sourceDigest, D1);
  assert.equal(out.platforms?.length, 1);
});

test('adds tags the registry has before Sitecore\'s file lists them', () => {
  const repos = normalize(validateSource(source(D1, [])));
  const listed = { digest: D2, created: '2026-12-11T20:00:00Z', updated: '2026-12-11T20:00:00Z' };
  addRegistryOnly(repos, new Map([['sxp/sitecore-xp1-cm', new Map([['10.4.1.012149.2600-10.0.20348.6100-ltsc2022', listed]])]]));
  const added = repos[0]!.tags.find((t) => t.inSource === false)!;
  assert.equal(added.kind, 'fixed');
  assert.equal(added.osBuild, '10.0.20348.6100');
  assert.deepEqual(added.targets, ['ltsc2022']);
  assert.doesNotThrow(() => validateTagsFile(buildTagsFile(repos, '2026-12-11T20:05:00Z')));
});

test('a full check is due once a day, in the 04:00 UTC hour', () => {
  const at = (iso: string) => new Date(iso);
  assert.equal(fullCheckDue(undefined, at('2026-12-13T04:05:00Z')), true);
  assert.equal(fullCheckDue(undefined, at('2026-12-13T05:05:00Z')), false);
  assert.equal(fullCheckDue('2026-12-12T04:10:00Z', at('2026-12-13T04:05:00Z')), true);
  assert.equal(fullCheckDue('2026-12-13T04:01:00Z', at('2026-12-13T04:40:00Z')), false);
  assert.equal(fullCheckDue('2026-12-12T04:10:00Z', at('2026-12-13T12:00:00Z')), false);
  const file = buildTagsFile([], '2026-12-13T04:20:00Z', '2026-12-13T04:20:00Z');
  assert.equal(validateTagsFile(file).lastFullCheck, '2026-12-13T04:20:00Z');
  assert.throws(() => validateTagsFile({ ...file, lastFullCheck: 'yesterday' }));
});
