// Pure Markdown -> MDX transforms used by sync.mjs. No I/O here so the rules
// stay testable in plain Node.

import path from "node:path";

/**
 * @typedef {object} LinkContext
 * @property {string} org GitHub organization that owns the source repository.
 * @property {string} repo Source repository name.
 * @property {string} ref Git ref the content was read from.
 * @property {string} sourcePath Repository-relative path of the file being transformed.
 * @property {Map<string, string>} published Repository-relative path -> site URL, for this repository.
 * @property {Map<string, Map<string, string>>} [publishedByRepo] The same map for every synced repository.
 */

const FENCE = /^\s*(`{3,}|~{3,})/;
const LINK = /(!?)\[((?:[^\][]|\[[^\][]*\])*)\]\(\s*<?([^)\s>]+)>?((?:\s+"[^"]*")?)\s*\)/g;
const AUTOLINK = /<((?:https?:\/\/|mailto:)[^>\s]+)>/g;

const CODE_SPAN = /`+[^`]*`+/g;

/**
 * Apply `fn` to every line outside fenced code blocks.
 * @param {string} markdown
 * @param {(line: string) => string} fn
 * @returns {string}
 */
export function mapLines(markdown, fn) {
  /** @type {string | undefined} */
  let fence;
  return markdown
    .split("\n")
    .map((line) => {
      const match = FENCE.exec(line);
      if (fence) {
        if (match && match[1][0] === fence[0] && match[1].length >= fence.length) fence = undefined;
        return line;
      }
      if (match) {
        fence = match[1];
        return line;
      }
      return fn(line);
    })
    .join("\n");
}

/**
 * Apply `fn` to the prose of a Markdown document, leaving fenced code blocks
 * and inline code spans untouched.
 * @param {string} markdown
 * @param {(prose: string) => string} fn
 * @returns {string}
 */
export function mapProse(markdown, fn) {
  return mapLines(markdown, (line) =>
    line
      .split(/(`+[^`]*`+)/)
      .map((part, index) => (index % 2 === 1 ? part : fn(part)))
      .join(""),
  );
}

/**
 * Rewrite link and image targets. Link text may contain code spans, so this
 * works on whole lines and only skips links that start inside a code span.
 * @param {string} markdown
 * @param {LinkContext} context
 * @returns {string}
 */
export function rewriteLinks(markdown, context) {
  return mapLines(markdown, (line) => {
    const spans = [...line.matchAll(CODE_SPAN)].map((match) => [match.index, match.index + match[0].length]);
    return line.replace(LINK, (all, bang, text, target, title, offset) => {
      if (spans.some(([start, end]) => offset > start && offset < end)) return all;
      return `${bang}[${text}](${resolveTarget(target, bang === "!", context)}${title})`;
    });
  });
}

/**
 * Resolve a link or image target found in a synced file.
 * @param {string} target
 * @param {boolean} isImage
 * @param {LinkContext} context
 * @returns {string}
 */
export function resolveTarget(target, isImage, context) {
  if (target.startsWith("#") || /^(mailto|tel):/.test(target)) return target;

  const [bare, fragment = ""] = splitFragment(target);
  const github = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/[^/]+\/(.+)$/.exec(bare);
  if (github && github[1] === context.org) {
    const site = context.publishedByRepo?.get(github[2])?.get(github[3]);
    if (site) return site + fragment;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//")) return target;

  const repoPath = path.posix.normalize(
    bare.startsWith("/") ? bare.slice(1) : path.posix.join(path.posix.dirname(context.sourcePath), bare),
  );
  if (repoPath.startsWith("..")) return target;
  if (isImage) {
    return `https://raw.githubusercontent.com/${context.org}/${context.repo}/${context.ref}/${repoPath}`;
  }
  const site = context.published.get(repoPath);
  if (site) return site + fragment;
  return `https://github.com/${context.org}/${context.repo}/blob/${context.ref}/${repoPath}${fragment}`;
}

/**
 * @param {string} target
 * @returns {[string, string?]}
 */
function splitFragment(target) {
  const index = target.indexOf("#");
  return index === -1 ? [target] : [target.slice(0, index), target.slice(index)];
}

/**
 * Rewrite links and images, then neutralize characters MDX would parse as JSX
 * or expressions.
 * @param {string} markdown
 * @param {LinkContext} context
 * @returns {string}
 */
export function toMdx(markdown, context) {
  return mapProse(rewriteLinks(markdown, context), (prose) =>
    prose
      .replace(AUTOLINK, (_all, url) => `[${url.replace(/^mailto:/, "")}](${url})`)
      .replace(/<br\s*\/?>/gi, "<br />")
      .replace(/<(?!br \/>)/g, "\\<")
      .replace(/[{}]/g, (brace) => `\\${brace}`),
  );
}

/**
 * Drop the centered HTML banner (cover, title, tagline, badges) that opens an
 * extension README. Returns the body starting at the first prose line.
 * @param {string} markdown
 * @returns {string}
 */
export function stripHtmlBanner(markdown) {
  const lines = markdown.split("\n");
  let index = 0;
  while (index < lines.length && (lines[index].trim() === "" || /^\s*</.test(lines[index]))) index += 1;
  return lines.slice(index).join("\n");
}

/**
 * Split a document into its first level-one heading and the remainder.
 * @param {string} markdown
 * @returns {{ title: string | undefined, body: string }}
 */
export function takeTitle(markdown) {
  const match = /^#\s+(.+?)\s*#*\s*$/m.exec(markdown);
  if (!match) return { title: undefined, body: markdown };
  const before = markdown.slice(0, match.index);
  if (before.trim() !== "") return { title: undefined, body: markdown };
  return { title: match[1], body: markdown.slice(match.index + match[0].length).replace(/^\n+/, "") };
}

/**
 * First prose paragraph as plain text, for the page description.
 * @param {string} markdown
 * @param {number} [limit]
 * @returns {string}
 */
export function firstParagraph(markdown, limit = 200) {
  for (const block of markdown.split(/\n\s*\n/)) {
    const text = block.trim();
    if (!text || /^(#|[-*+] |\d+\. |\||```|~~~|<|>|!\[)/.test(text)) continue;
    const plain = text
      .replace(/\s+/g, " ")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[`*_]/g, "");
    if (plain.length <= limit) return plain;
    const sentence = /^(.{40,}?[.!?])\s/.exec(plain);
    if (sentence && sentence[1].length <= limit) return sentence[1];
    return `${plain.slice(0, limit - 1).replace(/\s+\S*$/, "")}…`;
  }
  return "";
}

/**
 * Serialize a flat frontmatter record as YAML.
 * @param {Record<string, string | undefined>} fields
 * @returns {string}
 */
export function frontmatter(fields) {
  const lines = Object.entries(fields)
    .filter(([, value]) => value !== undefined && value !== "")
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
  return `---\n${lines.join("\n")}\n---\n`;
}
