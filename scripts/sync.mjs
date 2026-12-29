// Pull the documentation that lives in each source repository into pages/ and
// write docs.json from docs.template.json. The source repositories stay the
// single source of truth; nothing generated here is committed.
//
//   node scripts/sync.mjs              read from GitHub at the ref in sources.json
//   node scripts/sync.mjs --local ..   read sibling checkouts instead (uncommitted edits included)

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OG_HEIGHT, OG_WIDTH, findChrome, renderOgImages } from "./og.mjs";
import { dropSections, firstParagraph, frontmatter, replaceSectionSteps, splitFooter, stripHtmlBanner, takeTitle, toMdx } from "./transform.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pagesDir = path.join(root, "pages");

/** @param {string} file */
async function readJson(file) {
  return JSON.parse(await readFile(path.join(root, file), "utf8"));
}

const sources = await readJson("sources.json");
const localIndex = process.argv.indexOf("--local");
const localRoot = localIndex === -1 ? undefined : path.resolve(process.argv[localIndex + 1] ?? "..");
const token = process.env.GITHUB_TOKEN;

// --og renders an Open Graph image per page. It needs a local Chrome; without
// one the pages keep Holocron's generated images.
const chrome = process.argv.includes("--og") ? findChrome() : undefined;
if (process.argv.includes("--og") && !chrome) console.warn("--og: no Chrome or Chromium found, keeping the default Open Graph images");
/** @type {import("./og.mjs").OgEntry[]} */
const ogEntries = [];

/**
 * Read one file from a source repository.
 * @param {{ repo: string, localDir?: string }} source
 * @param {string} file
 * @returns {Promise<string>}
 */
async function readSource(source, file) {
  if (localRoot) return readFile(path.join(localRoot, source.localDir ?? source.repo, file), "utf8");
  const url = `https://raw.githubusercontent.com/${sources.org}/${source.repo}/${sources.ref}/${file}`;
  // GitHub's raw host returns the odd 5xx or 429; a couple of retries keeps a
  // deploy from failing on one of some fifty requests.
  let response = await fetch(url, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  for (let attempt = 1; attempt <= 3 && (response.status >= 500 || response.status === 429); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    response = await fetch(url, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  }
  if (!response.ok) throw new Error(`${source.repo}/${file}: HTTP ${response.status}`);
  return response.text();
}

/** @param {string} slug @param {{ slug: string }} page */
const siteUrl = (slug, page) => `/${slug}/${page.slug}`;

const projects = [
  ...sources.providers.map((/** @type {any} */ provider) => ({ ...provider, pages: provider.pages ?? sources.pages, kind: "provider" })),
  { ...sources.kit, kind: "kit" },
];

/** @type {Map<string, Map<string, string>>} */
const publishedByRepo = new Map(
  projects.map((project) => [
    project.repo,
    new Map(project.pages.map((/** @type {any} */ page) => [page.path, siteUrl(project.slug, page)])),
  ]),
);

const STEPS_MARKER = "@@site-next-steps@@";
const NEXT_STEPS = {
  setup: { title: "Set up", icon: "lucide:plug", text: "Requirements, connecting an account or key, commands, settings, and troubleshooting." },
  models: { title: "Models", icon: "lucide:boxes", text: "Discovery, reasoning controls, context limits, and pricing." },
};

/**
 * Cards that stand in for a README's quick-start steps, which the setup page
 * already covers.
 * @param {any} project
 * @returns {string}
 */
function nextSteps(project) {
  const cards = project.pages
    .filter((/** @type {any} */ page) => page.slug in NEXT_STEPS)
    .map((/** @type {any} */ page) => {
      const card = NEXT_STEPS[/** @type {keyof typeof NEXT_STEPS} */ (page.slug)];
      return [`  <Card title="${card.title}" icon="${card.icon}" href="${siteUrl(project.slug, page)}">`, `    ${card.text}`, `  </Card>`].join("\n");
    });
  return ["## Get started", "", `<Columns cols={${Math.min(cards.length, 2)}}>`, cards.join("\n\n"), "</Columns>"].join("\n");
}

/**
 * @param {any} project
 * @returns {Promise<{ slug: string, pages: string[] }>}
 */
async function syncProject(project) {
  const manifest = JSON.parse(await readSource(project, "package.json"));
  const repoUrl = `https://github.com/${sources.org}/${project.repo}`;
  const outDir = path.join(pagesDir, project.slug);
  await mkdir(outDir, { recursive: true });

  await Promise.all(
    project.pages.map(async (/** @type {any} */ page) => {
      const raw = (await readSource(project, page.path)).replace(/\r\n/g, "\n");
      const isReadme = page.path === "README.md";
      const drop = page.dropSections ?? [];
      const { body: main, footer } = drop.length > 0 ? splitFooter(raw) : { body: raw, footer: "" };
      const steps = page.replaceSteps;
      const withoutSteps = steps ? replaceSectionSteps(dropSections(main, drop), steps.section, { marker: STEPS_MARKER, heading: steps.heading }) : dropSections(main, drop);
      const kept = [withoutSteps.replace(/\s+$/, ""), footer].filter(Boolean).join("\n\n");
      const { title: heading, body } = takeTitle(isReadme ? stripHtmlBanner(kept) : kept);
      const title = isReadme
        ? project.kind === "kit"
          ? "Copilot Chat Kit"
          : (manifest.displayName ?? project.name)
        : `${heading ?? page.sidebarTitle} · ${project.name}`;
      const description = isReadme && manifest.description ? manifest.description : firstParagraph(body);

      const context = {
        org: sources.org,
        repo: project.repo,
        ref: sources.ref,
        sourcePath: page.path,
        published: /** @type {Map<string, string>} */ (publishedByRepo.get(project.repo)),
        publishedByRepo,
      };

      const intro = [`# ${isReadme ? title : (heading ?? page.sidebarTitle)}`];
      if (isReadme && project.kind === "provider") {
        const item = `${manifest.publisher ?? sources.publisher}.${manifest.name}`;
        intro.push(
          [
          `<Columns cols={2}>`,
          `  <Card title="Install from the Marketplace" icon="lucide:download" href="https://marketplace.visualstudio.com/items?itemName=${item}">`,
          `    \`${item}\` · v${manifest.version}`,
          `  </Card>`,
          `  <Card title="Source on GitHub" icon="lucide:git-branch" href="${repoUrl}">`,
          `    \`${sources.org}/${project.repo}\``,
          `  </Card>`,
          `</Columns>`,
          ].join("\n"),
        );
      }

      const ogFile = `${project.slug}/${page.slug}.png`;
      if (chrome) {
        ogEntries.push({
          file: ogFile,
          title: isReadme ? title : (heading ?? page.sidebarTitle),
          label: isReadme ? undefined : project.name,
          description: manifest.description,
          icon: project.icon,
        });
      }

      const output = [
        frontmatter({
          title,
          sidebarTitle: page.sidebarTitle,
          description,
          icon: isReadme ? project.icon : undefined,
          "og:image": chrome ? `/og/${ogFile}` : undefined,
          "og:image:width": chrome ? OG_WIDTH : undefined,
          "og:image:height": chrome ? OG_HEIGHT : undefined,
        }),
        intro.join("\n\n"),
        toMdx(body, context).trim().replace(STEPS_MARKER, nextSteps(project)),
        "---",
        `<small>Synced from [\`${sources.org}/${project.repo}/${page.path}\`](${repoUrl}/blob/${sources.ref}/${page.path}). Edit it there.</small>`,
        "",
      ].join("\n\n");
      await writeFile(path.join(outDir, `${page.slug}.mdx`), output);
    }),
  );

  return { slug: project.slug, pages: project.pages.map((/** @type {any} */ page) => `${project.slug}/${page.slug}`) };
}

// Remove earlier output so pages dropped from sources.json do not linger.
await Promise.all(projects.map((project) => rm(path.join(pagesDir, project.slug), { recursive: true, force: true })));
const synced = await Promise.all(projects.map(syncProject));

const ogDir = path.join(root, "public/og");
await Promise.all(projects.map((project) => rm(path.join(ogDir, project.slug), { recursive: true, force: true })));
if (chrome) await renderOgImages(ogEntries, { chrome, outDir: ogDir });
const bySlug = new Map(synced.map((entry) => [entry.slug, entry.pages]));

const template = await readJson("docs.template.json");
// One dropdown entry per project, so the sidebar only lists the pages of the
// project being read.
template.navigation.dropdowns.push(
  ...projects.map((project) => ({
    dropdown: project.name,
    icon: project.icon,
    groups: [{ group: project.name, pages: bySlug.get(project.slug) }],
  })),
);
template.redirects = [
  ...(template.redirects ?? []),
  ...projects.map((project) => ({ source: `/${project.slug}`, destination: siteUrl(project.slug, project.pages[0]) })),
];
await writeFile(path.join(root, "docs.json"), `${JSON.stringify(template, null, 2)}\n`);

const count = synced.reduce((total, entry) => total + entry.pages.length, 0);
if (chrome) console.log(`rendered ${ogEntries.length} Open Graph images`);
console.log(`synced ${count} pages from ${projects.length} repositories (${localRoot ? `local: ${localRoot}` : `${sources.org}@${sources.ref}`})`);
