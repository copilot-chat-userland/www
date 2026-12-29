import assert from "node:assert/strict";
import test from "node:test";
import { dropSections, firstParagraph, frontmatter, mapProse, replaceSectionSteps, resolveTarget, splitFooter, stripHtmlBanner, takeTitle, toMdx } from "./transform.mjs";

const published = new Map([
  ["README.md", "/grok/overview"],
  ["docs/setup.md", "/grok/setup"],
  ["docs/security.md", "/grok/security"],
]);
const context = {
  org: "copilot-chat-userland",
  repo: "grok",
  ref: "main",
  sourcePath: "docs/setup.md",
  published,
  publishedByRepo: new Map([
    ["grok", published],
    ["kit", new Map([["README.md", "/kit/overview"]])],
  ]),
};

test("relative links to published pages become site links and keep fragments", () => {
  assert.equal(resolveTarget("security.md", false, context), "/grok/security");
  assert.equal(resolveTarget("./security.md#keys", false, context), "/grok/security#keys");
  assert.equal(resolveTarget("../README.md", false, context), "/grok/overview");
});

test("relative links to unpublished files point at the source repository", () => {
  assert.equal(
    resolveTarget("../src/extension.ts", false, context),
    "https://github.com/copilot-chat-userland/grok/blob/main/src/extension.ts",
  );
  assert.equal(
    resolveTarget("../SECURITY.md", false, context),
    "https://github.com/copilot-chat-userland/grok/blob/main/SECURITY.md",
  );
});

test("README links resolve from the repository root", () => {
  const readme = { ...context, sourcePath: "README.md" };
  assert.equal(resolveTarget("docs/security.md", false, readme), "/grok/security");
  assert.equal(resolveTarget("LICENSE", false, readme), "https://github.com/copilot-chat-userland/grok/blob/main/LICENSE");
});

test("absolute GitHub blob links to published pages become site links, across repositories", () => {
  assert.equal(
    resolveTarget("https://github.com/copilot-chat-userland/grok/blob/main/docs/setup.md", false, context),
    "/grok/setup",
  );
  assert.equal(
    resolveTarget("https://github.com/copilot-chat-userland/kit/blob/main/README.md#modules", false, context),
    "/kit/overview#modules",
  );
});

test("external, anchor, and escaping targets are left alone", () => {
  for (const target of ["https://example.com/a.md", "#usage", "mailto:a@example.com", "../../elsewhere.md"]) {
    assert.equal(resolveTarget(target, false, context), target);
  }
});

test("relative images load from the raw source", () => {
  assert.equal(
    resolveTarget("../assets/cover.jpg", true, context),
    "https://raw.githubusercontent.com/copilot-chat-userland/grok/main/assets/cover.jpg",
  );
});

test("toMdx rewrites links, converts autolinks, and escapes JSX and expressions", () => {
  const input = "See [security](security.md) at <https://example.com>, use <version> and {braces}.";
  assert.equal(
    toMdx(input, context),
    "See [security](/grok/security) at [https://example.com](https://example.com), use \\<version> and \\{braces\\}.",
  );
});

test("toMdx keeps link text that contains inline code and titles", () => {
  assert.equal(
    toMdx('[`auth.ts`](../src/auth.ts "Auth")', context),
    '[`auth.ts`](https://github.com/copilot-chat-userland/grok/blob/main/src/auth.ts "Auth")',
  );
});

test("code spans and fenced blocks are untouched", () => {
  const input = ["Inline `<a> {b}` stays.", "```mermaid", "A[one<br/>two] --> B{x}", "```", "After <b>."].join("\n");
  const output = toMdx(input, context);
  assert.match(output, /Inline `<a> \{b\}` stays\./);
  assert.match(output, /A\[one<br\/>two\] --> B\{x\}/);
  assert.match(output, /After \\<b>\./);
});

test("a longer fence is not closed by a shorter one", () => {
  const input = ["````md", "```", "<raw>", "```", "````", "<out>"].join("\n");
  assert.equal(mapProse(input, () => "X"), ["````md", "```", "<raw>", "```", "````", "X"].join("\n"));
});

test("stripHtmlBanner drops the centered README header only", () => {
  const readme = ['<p align="center">', '  <img src="x.jpg">', "</p>", "", '<h1 align="center">Title</h1>', "", "First prose.", "", "<p>kept</p>"].join("\n");
  assert.equal(stripHtmlBanner(readme), "First prose.\n\n<p>kept</p>");
  assert.equal(stripHtmlBanner("# Kit\n\nBody"), "# Kit\n\nBody");
});

test("takeTitle splits a leading heading and ignores later ones", () => {
  assert.deepEqual(takeTitle("# Setup and usage\n\nBody"), { title: "Setup and usage", body: "Body" });
  assert.deepEqual(takeTitle("Intro\n\n# Later"), { title: undefined, body: "Intro\n\n# Later" });
});

test("firstParagraph skips structure and strips inline markup", () => {
  assert.equal(firstParagraph("## Requirements\n\n- a\n\nUse the **key** from [keys](https://x.y)."), "Use the key from keys.");
  assert.equal(firstParagraph("| a |\n| - |"), "");
  assert.ok(firstParagraph(`${"word ".repeat(80)}`).length <= 200);
});

test("frontmatter quotes values and omits empty ones", () => {
  assert.equal(frontmatter({ title: 'A: "b"', icon: undefined, description: "" }), '---\ntitle: "A: \\"b\\""\n---\n');
});

test("links written inside a code span are not rewritten", () => {
  assert.equal(toMdx("Write `[text](security.md)` literally.", context), "Write `[text](security.md)` literally.");
});

test("dropSections removes a section up to the next heading of the same level", () => {
  const input = ["Intro", "## Keep", "a", "## Documentation", "- link", "### Nested", "b", "## Related projects", "c", "", "Closing line is part of the last section."].join("\n");
  assert.equal(dropSections(input, ["Documentation"]), ["Intro", "## Keep", "a", "## Related projects", "c", "", "Closing line is part of the last section."].join("\n"));
  assert.equal(dropSections(input, []), input);
});

test("dropSections ignores headings inside code fences", () => {
  const input = ["## Documentation", "```md", "## Keep", "```", "tail", "## Keep", "x"].join("\n");
  assert.equal(dropSections(input, ["documentation"]), "## Keep\nx");
});

test("splitFooter separates a closing paragraph but not a closing list", () => {
  assert.deepEqual(splitFooter("## A\n\n- x\n\nUnofficial project. [MIT](LICENSE).\n"), { body: "## A\n\n- x", footer: "Unofficial project. [MIT](LICENSE)." });
  assert.deepEqual(splitFooter("## A\n\n- x\n- y\n"), { body: "## A\n\n- x\n- y\n", footer: "" });
});

test("replaceSectionSteps swaps the opening steps for a marker and renames the rest", () => {
  const input = ["## Highlights", "- a", "", "## Quick start", "", "1. Install it.", "2. Add a key,", "   then name it.", "", "Extra note.", "", "### Moving", "", "1. Kept step.", "", "## Later", "x"].join("\n");
  assert.equal(
    replaceSectionSteps(input, "Quick start", { marker: "@@m@@", heading: "Good to know" }),
    ["## Highlights", "- a", "", "@@m@@", "", "## Good to know", "", "Extra note.", "", "### Moving", "", "1. Kept step.", "", "## Later", "x"].join("\n"),
  );
});

test("replaceSectionSteps drops the heading when only steps were there, and ignores a missing section", () => {
  assert.equal(replaceSectionSteps("## Quick start\n\n1. One.\n2. Two.\n\n## Next\ny", "Quick start", { marker: "@@m@@", heading: "Notes" }), "@@m@@\n\n## Next\ny");
  assert.equal(replaceSectionSteps("## Other\n\ntext", "Quick start", { marker: "@@m@@", heading: "Notes" }), "## Other\n\ntext");
});

test("frontmatter quotes keys that are not plain words and keeps numbers bare", () => {
  assert.equal(frontmatter({ "og:image": "/og/a.png", "og:image:width": 1200 }), '---\n"og:image": "/og/a.png"\n"og:image:width": 1200\n---\n');
});
