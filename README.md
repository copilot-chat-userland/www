# www

Documentation site for the [copilot-chat-userland](https://github.com/copilot-chat-userland) extensions and the kit they share. Built with [Holocron](https://holocron.so) and deployed to Cloudflare Workers.

Live at <https://copilot-chat-userland.nibras.co>.

## How content gets here

The docs are not written in this repository. Each project keeps its own `README.md` and `docs/*.md`, so they stay correct on GitHub and next to the code they describe. This site pulls them in at build time.

```
ampersand-bridge/README.md, docs/*.md ─┐
codex-bridge/README.md, docs/*.md ─────┤
…                                      ├─ scripts/sync.mjs ─> pages/<project>/*.mdx + docs.json ─> vite build ─> Worker
kit/README.md, CONTRIBUTING.md ────────┘
```

- [`sources.json`](sources.json) lists the repositories, the files to publish from each, and the ref to read (`main`).
- [`scripts/sync.mjs`](scripts/sync.mjs) fetches those files, converts them to MDX, and writes `docs.json` from [`docs.template.json`](docs.template.json). Its output (`pages/<project>/`, `docs.json`) is ignored by git.
- [`scripts/transform.mjs`](scripts/transform.mjs) holds the conversion rules: links between published pages become site links, links to other files point at the source repository, relative images load from the source repository, and characters MDX would read as JSX are escaped.
- A page entry can list `dropSections`: README sections the site's own navigation already covers (`Documentation`, `Related projects`) are left out of the overview page.
- A page entry can set `replaceSteps`: the numbered steps that open a README's `Quick start` repeat the setup page, so the overview shows cards linking to Setup and Models in their place and keeps the notes that follow under `Good to know`.
- Each project is one entry in the header dropdown, so the sidebar lists only the pages of the project being read.
- [`pages/index.mdx`](pages/index.mdx) is the only page written here.

To fix a docs page, edit it in its own repository. To add a project or a page, edit `sources.json`.

## Commands

```bash
npm ci
npm run dev          # sync from GitHub, then start the dev server
npm run dev:local    # sync from sibling checkouts in ../ instead, uncommitted edits included
npm test             # transform rules
npm run check        # tests and a production build; broken links fail the build
npm run deploy       # build and deploy with wrangler
```

`dev:local` expects the checkouts named by `localDir` in `sources.json` next to this one.

## Deployment

[`deploy.yml`](.github/workflows/deploy.yml) builds on every push and pull request, and deploys from `main`. It also runs daily and on a `docs-changed` repository dispatch, so the site picks up changes made in the source repositories. The deploy step is skipped until the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets exist. The domain is a Worker custom domain set in [`wrangler.jsonc`](wrangler.jsonc); the `workers.dev` URL is off.

The site also serves `/llms.txt`, `/llms-full.txt`, `/docs.zip`, and a `.md` route for every page.

## Open Graph images

Every page gets its own 1200×630 image in the site's dark theme: the wordmark, the project glyph, the page title, and the project description. The landing page's image shows only the org glyph and the wordmark side by side.

- `npm run build` runs the sync with `--og`, which renders one image per synced page into `public/og/<project>/` with a locally installed Chrome or Chromium (`CHROME_PATH` overrides the lookup). These are ignored by git. Without Chrome the build still works and pages keep Holocron's generated images.
- `npm run dev` skips this step.
- The landing page's image, `public/og/index.png`, is committed. Run `npm run og` to redraw it after changing the org glyph, the wordmark, or the template in [`scripts/og.mjs`](scripts/og.mjs).

## Design

The site keeps Holocron's default look and generated wordmark. [`public/icons/`](public/icons) holds one monoline `currentColor` glyph per project, used in the sidebar and on cards. [`design/`](design) holds the earlier design-system exploration.

Unofficial project; not affiliated with the providers, GitHub, or Microsoft. Licensed under [MIT](LICENSE).
