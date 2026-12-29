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
 * Serialize a flat frontmatter record as YAML. Keys that are not plain words,
 * such as `og:image`, are quoted.
 * @param {Record<string, string | number | undefined>} fields
 * @returns {string}
 */
export function frontmatter(fields) {
  const lines = Object.entries(fields)
    .filter(([, value]) => value !== undefined && value !== "")
    .map(([key, value]) => `${/^[A-Za-z_][\w-]*$/.test(key) ? key : JSON.stringify(key)}: ${JSON.stringify(value)}`);
  return `---\n${lines.join("\n")}\n---\n`;
}

/**
 * Remove whole sections by heading text. A section runs from its heading to
 * the next heading of the same or a higher level.
 * @param {string} markdown
 * @param {string[]} titles
 * @returns {string}
 */
export function dropSections(markdown, titles) {
  if (titles.length === 0) return markdown;
  const wanted = new Set(titles.map((title) => title.toLowerCase()));
  /** @type {string | undefined} */
  let fence;
  let dropping = 0;
  return markdown
    .split("\n")
    .filter((line) => {
      const fenceMatch = FENCE.exec(line);
      if (fence) {
        if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = undefined;
        return dropping === 0;
      }
      if (fenceMatch) {
        fence = fenceMatch[1];
        return dropping === 0;
      }
      const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
      if (heading) {
        const level = heading[1].length;
        if (dropping && level <= dropping) dropping = 0;
        if (!dropping && wanted.has(heading[2].toLowerCase())) dropping = level;
      }
      return dropping === 0;
    })
    .join("\n");
}

/**
 * Split off a closing paragraph (a README's license and affiliation note) so
 * it survives when the section above it is dropped.
 * @param {string} markdown
 * @returns {{ body: string, footer: string }}
 */
export function splitFooter(markdown) {
  const trimmed = markdown.replace(/\s+$/, "");
  const index = trimmed.lastIndexOf("\n\n");
  if (index === -1) return { body: markdown, footer: "" };
  const last = trimmed.slice(index + 2);
  if (/^(#|[-*+] |\d+\. |\||```|~~~|<|>)/.test(last) || last.includes("\n\n")) return { body: markdown, footer: "" };
  return { body: trimmed.slice(0, index), footer: last };
}

/**
 * Replace the numbered steps that open a section with a marker line, and
 * rename what is left of the section. The marker is swapped for site-only
 * markup after the Markdown has been converted. A section with nothing left
 * after its steps loses its heading.
 * @param {string} markdown
 * @param {string} title Heading text of the section to rewrite.
 * @param {{ marker: string, heading: string }} options
 * @returns {string}
 */
export function replaceSectionSteps(markdown, title, { marker, heading }) {
  const lines = markdown.split("\n");
  /** @type {string | undefined} */
  let fence;
  let start = -1;
  let end = lines.length;
  let level = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const fenceMatch = FENCE.exec(lines[index]);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = undefined;
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      continue;
    }
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(lines[index]);
    if (!match) continue;
    if (start === -1) {
      if (match[2].toLowerCase() === title.toLowerCase()) {
        start = index;
        level = match[1].length;
      }
    } else if (match[1].length <= level) {
      end = index;
      break;
    }
  }
  if (start === -1) return markdown;

  const body = lines.slice(start + 1, end);
  /** @type {string[]} */
  const rest = [];
  let inList = false;
  let pastSteps = false;
  for (const line of body) {
    if (!pastSteps) {
      if (/^\d+\.\s/.test(line)) {
        inList = true;
        continue;
      }
      if (inList && (line.trim() === "" || /^\s+\S/.test(line))) continue;
      if (inList) pastSteps = true;
    }
    rest.push(line);
  }
  const remaining = rest.join("\n").trim();
  const section = remaining ? [marker, "", `${"#".repeat(level)} ${heading}`, "", remaining, ""] : [marker, ""];
  return [...lines.slice(0, start), ...section, ...lines.slice(end)].join("\n");
}
