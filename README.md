# scr-tags

**Unofficial community tool.** Not affiliated with, endorsed by or supported by Sitecore.

A static web app for browsing the container image tags published to `scr.sitecore.com`:
search and filter tags, see which fixed tag each moving tag (such as `10.4.1-ltsc2022`) points to,
and follow digest and OS build changes over time.

## Why

Sitecore's images get new builds over time. A moving tag such as `10.4.1-ltsc2022` switches to an
image with a newer Windows OS build, or a new fixed tag appears for a new Sitecore build. The tag
name stays the same when it moves, so the change is easy to miss, and Sitecore's tag list can be
updated later than the registry.

Teams that rebuild and redeploy when a newer image is out, for example after the monthly Windows
security updates, need to know when it's available. This tool checks the registry every 5 minutes
and shows what changed, usually within 5–15 minutes: which tag moved, its new digest and its OS
build.

It shows that an image changed, not what the change fixes. For that, see Sitecore's and
Microsoft's release notes. Checks can run late or fail, so treat it as a convenience, not a
guarantee.

## Features

- **Search and filters**: product/image or tag, namespace, Sitecore version, Windows target, OS build
  and date range ("Updated", or "Published" on the Calendar). Filters and the Tags table's sort
  order live in the URL, so any view can be shared or bookmarked.
  On wide screens the filter bar and the Tags column names stay at the top while you scroll.
- **Tags**: every tag, newest first; select a column header to sort by image, type, OS build, Windows
  version or update time. A copy button next to each tag and digest puts it on the clipboard.
- **Products**: tags grouped by image, most recently updated image first. Each moving tag shows the
  fixed tag it points to (matched by digest), its OS build and when it was last updated.
- **Calendar**: a month grid with the number of new fixed tags (new builds) Sitecore published each
  day, back to the start of its tag list. Month and year pickers jump straight to any month. Select a day to list those tags by image, plus each moving
  tag change recorded that day, including several updates to the same tag on the same day.
- **What's new**: the latest changes first, grouped by the data check that found them, shown as
  before → after for OS build and digest.
- **Local | UTC** switch in the header: every time is shown once, in the zone you choose (local by
  default, remembered in your browser). Hovering a time shows it in the other zone and where it came
  from (the registry, or Sitecore's tag list). Calendar days, day headings and the date filter follow
  the same choice.
- **Saved filters**: once filters are set, "Save filters" in the filter bar names them; the "Saved"
  menu next to the filters loads one, renames it (pencil) or deletes it (trash, with a few seconds
  to undo). Stored in your browser's localStorage.
- **Live updates**: the page checks for new data every 5 minutes (or every 1 or 15 minutes, or never;
  your choice is saved in the browser) with a small HEAD request that compares the data file's ETag,
  reloads the data when it changed, and shows a notice with how many moving tags changed, one
  example and a "Show changes" link. **Check now** in the Live menu checks right
  away.
- **Light and dark themes**: follows the system by default, or pick one.
- **Summary**: the header shows the latest push to scr.sitecore.com (which image and tag, and
  when), when this tool's data was last refreshed, and that Sitecore's tag list can lag the
  registry.
- **Copy buttons** next to tags and digests, **keyboard** access throughout, and layouts for
  desktop, tablet and phone.

## How the data works

`.github/workflows/update-data.yml` runs in two modes:

- **Fast, every 5 minutes**: lists every image's tags through the registry's tag-listing API (an
  anonymous token request plus a listing request per image, well under a minute in all) and runs
  `docker manifest inspect` on moving tags whose digest moved, and on the few that aren't verified
  yet. It also picks up tags the registry already has but Sitecore's tag list doesn't (marked "Not in
  tag list yet" within 30 days of being pushed, then "Not in tag list"; tags whose registry image is
  newer are marked "Ahead of tag list").
- **Full, once a day**: inspects every moving tag (about 7,000; 10–15 minutes), as a safety net.
  It's one of the 5-minute runs in the 04:00 UTC hour: the script does a full check when the last
  one (recorded in `data/tags.json` as `lastFullCheck`) is over 20 hours old.

The fast check runs every 5 minutes so that a new image shows up here soon after it's pushed.
It's kept light for that reason: a token and a listing request per image, and a manifest check only
for a moving tag whose digest moved (or that isn't verified yet). The listing requests identify
themselves with a `User-Agent` naming this project and repository (`docker manifest inspect` sends
Docker's own). If the registry answers HTTP 429 (too many requests), new requests wait as long as it
asks, up to 2 minutes at a time, before carrying on; after 10 minutes of such waits in one run, the
run stops without writing anything.

GitHub may start scheduled runs a few minutes late, so expect changes to show up within roughly
5–15 minutes.

The registry, `scr.sitecore.com`, is the source of truth: it's what `docker pull` uses. Sitecore's
tag list says which images to check and shows what Sitecore has published; where the two
disagree, the registry wins and the tag list's value is kept alongside (`sourceDigest`,
`sourceOsBuild`, `sourceUpdated`) so the page can say the list is behind.

Each run:

1. Downloads Sitecore's [`sitecore-tags.json`](https://github.com/Sitecore/docker-images/blob/master/tags/sitecore-tags.json)
   and validates it against a schema (`src/shared/schema.ts`).
2. Lists every image's tags on the registry. Each tag's created and updated times (UTC), and each
   fixed tag's digest, come from this listing. A tag the registry doesn't list keeps the tag list's
   times and is flagged `sourceTimes`. If more than 5% of the listings fail, the run stops.
3. Checks moving tags (a tag without a Windows build in its name, such as `10.4.1-ltsc2022`
   or `10.4`) with `docker manifest inspect --verbose` for their digest and OS build. If the registry
   can't be reached for a tag, its last verified value is kept. If more than 5% of the checks of
   previously verified tags fail (once more than 20 have been checked), the run stops without
   writing anything. (A few listed tags have
   never been pullable; they stay "not verified" and don't count.)
4. Writes `data/tags.json` (the current snapshot) and appends to `data/history.json` one event per
   single-platform moving tag whose digest or OS build changed, with the time the change was
   detected. History is append-only and starts with the first run; the first run is the baseline.
   Multi-platform tags (for example `10.4`) aren't recorded separately, because their per-platform
   tags (`10.4-ltsc2022`, …) already are.
5. Validates both files again and commits only when something changed.

The app only ever reads these two files from its own origin. It validates them again when loading.

## Setup

Requirements: Node.js 24 or later. Docker is needed only to run the data update locally.

```sh
npm ci
npm run update-data   # fast check (MODE=full to inspect every moving tag; takes 10+ minutes)
npm run dev           # http://localhost:5173
```

On a corporate network that inspects TLS, add `NODE_OPTIONS=--use-system-ca`.
For a quick local run without the registry checks: `SKIP_VERIFY=1 npm run update-data`.
Don't commit data produced that way.

Other scripts:

| Script                  | Does                                            |
| ----------------------- | ----------------------------------------------- |
| `npm test`              | Unit tests for normalization, history and schema |
| `npm run validate-data` | Validates `data/*.json`                          |
| `npm run build`         | Type-checks and builds to `dist/`               |
| `npm run preview`       | Serves the built site                            |

## Using it

Use the hosted site linked from this repository's About section; there's no need to run your own
copy. Each copy that runs the data workflow adds its own load on `scr.sitecore.com`, so please don't
enable it unless you really need a separate instance.

## Deploying (maintainers)

1. In the repository settings, open **Pages** and set **Source** to **GitHub Actions**. Do this
   before the first push: every push to `main` also deploys.
2. Under **Secrets and variables → Actions → Variables**, add `ENABLE_DATA_UPDATES` = `true`.
   Without it the data workflow does nothing, which is what forks and copies get by default.
3. Push to `main`, open **Actions**, and run **Update data** once by hand. It commits fresh data
   and deploys the site, published at `https://<user>.github.io/<repo>/`.

After that, the fast check runs every 5 minutes and the full check once a day; a run that
commits new data also deploys. Actions minutes are free for public repositories; in a private one a
5-minute schedule would use far more than the free monthly minutes. GitHub disables scheduled
workflows after 60 days without repository activity; if that ever happens, re-enable **Update data**
under **Actions**. Don't require pull requests on `main`: the workflow pushes data commits directly.

## Security and privacy

- Strict Content-Security-Policy (`default-src 'self'`, no inline scripts or styles, Trusted Types
  required). GitHub Pages can't set headers, so it's delivered as a `<meta>` tag.
- All data is rendered with `textContent` / text nodes; the code never uses `innerHTML`.
- The data workflow installs no npm packages, and `.npmrc` disables install scripts.
- Data is validated against the schema when it's fetched, in CI before every deploy, and when the
  app loads it.
- No runtime third-party scripts, fonts, CDNs, analytics, tracking or cookies. Saved filters stay in
  localStorage. The Nunito font (SIL Open Font License) comes from the pinned
  `@fontsource-variable/nunito` package and is bundled with the site, so `font-src` is `'self'`.
- Dependencies are pinned to exact versions in `package-lock.json`. Workflows pin actions to commit
  SHAs and use least-privilege permissions (only the update job can write to the repository, only
  the deploy job can publish to Pages).

## Contributing

Issues and pull requests are welcome. You need Node.js 24; run `npm ci`, `npm test` and
`npm run build` before opening a pull request. Don't edit `data/` by hand: the workflow writes it.
Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Project layout

```
src/shared/schema.ts   data types and validators (used by scripts, build and app)
scripts/               update-data.ts, validate-data.ts, lib.ts (pure logic)
src/                   the app: main.ts, data.ts (indexing/filtering), state.ts (URL), views/
data/                  tags.json and history.json, written by the workflow
tests/                 node:test unit tests
```

## License and credits

This project's code is MIT-licensed (see [LICENSE](LICENSE)).

- Tag data is derived from [Sitecore/docker-images](https://github.com/Sitecore/docker-images)
  (MIT, © Sitecore Corporation) and from public metadata on `scr.sitecore.com`; it remains subject to
  its owners' terms.
- Sitecore is a registered trademark of Sitecore Corporation A/S. This project is not affiliated with,
  endorsed by or sponsored by Sitecore.
- The Nunito font (SIL Open Font License 1.1) and the Lucide icons (ISC) are bundled; their notices
  are in [public/third-party-notices.txt](public/third-party-notices.txt), which the site also serves.
