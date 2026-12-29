# Repository guidance

## Scope and setup

- These instructions apply to the entire repository.
- This is the Holocron documentation site for the copilot-chat-userland extensions and kit, deployed to Cloudflare Workers. Use Node.js 22+ and npm; `package-lock.json` is authoritative.
- Install from a clean checkout with `npm ci`.

## Code map

- `sources.json`: the repositories, files, and ref that become pages.
- `scripts/sync.mjs`: fetches the source files and writes `pages/<project>/*.mdx` and `docs.json`. Both are generated and ignored by git.
- `scripts/transform.mjs`, `scripts/transform.test.mjs`: pure Markdown-to-MDX rules and their tests.
- `scripts/og.mjs`: the Open Graph image template and its Chrome renderer. `sync.mjs --og` renders one image per page into `public/og/<project>/` (ignored by git); `public/og/index.png` is committed and redrawn with `npm run og`.
- `docs.template.json`: site name, theme, navbar, footer, and the first dropdown entry. `sync.mjs` appends one dropdown entry per project.
- `pages/index.mdx`: the landing page, the only page authored here.
- `vite.config.ts`, `wrangler.jsonc`: Holocron and Cloudflare Workers configuration.
- `public/icons/`: one `currentColor` SVG per project. Holocron inlines only the SVG's children, so stroke and fill attributes must sit on an inner `<g>`, not on the root `<svg>`.
- `design/`: design-system exploration.

## Commands

- `npm run dev:local` — sync from sibling checkouts in `../` and start the dev server.
- `npm run dev` — the same, reading from GitHub.
- `npm test` — transform rule tests.
- `npm run check` — tests and a production build. Broken internal links fail the build.

## Working agreements

- Do not write provider or kit documentation here. Change it in the source repository; this site syncs it.
- Do not commit `docs.json`, anything under `pages/<project>/`, or anything under `public/og/<project>/`.
- Keep `scripts/transform.mjs` free of I/O and cover rule changes in `scripts/transform.test.mjs`.
- `@cloudflare/vite-plugin` must stay on the major version `@holocron.so/vite` depends on. Version 2 builds, but every HTML page then returns 500.
- Never commit Cloudflare credentials. Deploys use repository secrets.

## Before handing off

- Run `npm run check`.
