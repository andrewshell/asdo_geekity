import { codeDiff, linkDiff, wordDiff } from './text.mjs';

const COLUMNS = ['path', 'wp_id', 'origin', 'body_source', 'match', 'notes'];

/** @param {string[][]} rows */
export function overlayTsv(rows) {
  return `${[COLUMNS, ...rows].map((row) => row.map((cell) => cell.replace(/[\t\n]/g, ' ')).join('\t')).join('\n')}\n`;
}

const CODE_DIFF_LIMIT = 10;

/**
 * What Andrew reviews: one section per item that keeps its WordPress body
 * because it differs from 11ty, prose differences first, then items whose
 * only difference is where links point.
 * @param {import('./plan.mjs').BodyDiff[]} diffs
 */
export function diffsMarkdown(diffs) {
  const prose = diffs.filter((diff) => diff.match === 'prose-diff');
  const links = diffs.filter((diff) => diff.match === 'link-diff');
  return [
    '# Overlay body diffs',
    '',
    `${diffs.length} items keep their WordPress body because it differs from the 11ty markdown:`,
    `${prose.length} in their prose and ${links.length} only in where their links and images point.`,
    'To take the 11ty body instead, add `"<WordPress id>": "11ty"` to scripts/overlay/overrides.json.',
    'In the diffs, [-…-] is only in WordPress and {+…+} is only in 11ty.',
    '',
    '## Prose differs',
    '',
    prose.map(proseSection).join('\n\n'),
    '',
    '## Only link destinations differ',
    '',
    'Links are compared as rendered, after the overlay rewrites both sides, ignoring order and trailing slashes.',
    '',
    links.map(linkSection).join('\n\n'),
    '',
  ].join('\n');
}

/** @param {import('./plan.mjs').BodyDiff} diff */
function proseSection(diff) {
  return [
    ...heading(diff),
    'Prose, WordPress → 11ty:',
    '',
    ...wordDiff(diff.wordpress.prose, diff.eleventy.prose)
      .split('\n')
      .map((line) => `> ${line}`),
    ...linkLines(diff),
    ...codeLines(diff),
  ].join('\n');
}

/** @param {import('./plan.mjs').BodyDiff} diff */
function linkSection(diff) {
  return [...heading(diff), ...linkLines(diff).slice(1), ...codeLines(diff)].join('\n');
}

function heading(diff) {
  return [`### ${diff.title || '(untitled)'} (WordPress ${diff.wpId})`, '', `\`${diff.path}\`, ${diff.permalink}`, ''];
}

function linkLines(diff) {
  const { wordpressOnly, eleventyOnly } = linkDiff(diff.wordpress.links, diff.eleventy.links);
  if (wordpressOnly.length === 0 && eleventyOnly.length === 0) return [];
  return [
    '',
    'Link destinations:',
    '',
    ...wordpressOnly.map((link) => `- [-${link}-]`),
    ...eleventyOnly.map((link) => `- {+${link}+}`),
  ];
}

function codeLines(diff) {
  if (!diff.codeAlsoDiffers) return [];
  const code = codeDiff(diff.wordpress.code, diff.eleventy.code);
  return [
    '',
    `Code blocks also differ (WordPress has ${diff.wordpress.code.length}, 11ty has ${diff.eleventy.code.length}), whitespace collapsed:`,
    '',
    ...code.slice(0, CODE_DIFF_LIMIT).map((block) => `- ${block.length > 400 ? `${block.slice(0, 400)} …` : block}`),
    ...(code.length > CODE_DIFF_LIMIT ? [`- … ${code.length - CODE_DIFF_LIMIT} more`] : []),
  ];
}
