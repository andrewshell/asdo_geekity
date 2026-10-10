import { codeDiff, wordDiff } from './text.mjs';

const COLUMNS = ['path', 'wp_id', 'origin', 'body_source', 'match', 'notes'];

/** @param {string[][]} rows */
export function overlayTsv(rows) {
  return `${[COLUMNS, ...rows].map((row) => row.map((cell) => cell.replace(/[\t\n]/g, ' ')).join('\t')).join('\n')}\n`;
}

const CODE_DIFF_LIMIT = 10;

/**
 * The word diffs Andrew reviews: one section per item whose WordPress prose
 * differs from 11ty, WordPress first.
 * @param {import('./plan.mjs').ProseDiff[]} diffs
 */
export function diffsMarkdown(diffs) {
  const sections = diffs.map((diff) => {
    const lines = [
      `## ${diff.title || '(untitled)'} (WordPress ${diff.wpId})`,
      '',
      `\`${diff.path}\`, ${diff.permalink}`,
      '',
      'Prose, WordPress → 11ty:',
      '',
      ...wordDiff(diff.wordpress.prose, diff.eleventy.prose)
        .split('\n')
        .map((line) => `> ${line}`),
    ];
    if (diff.codeAlsoDiffers) {
      const code = codeDiff(diff.wordpress.code, diff.eleventy.code);
      lines.push(
        '',
        `Code blocks also differ (WordPress has ${diff.wordpress.code.length}, 11ty has ${diff.eleventy.code.length}), whitespace collapsed:`,
        '',
        ...code.slice(0, CODE_DIFF_LIMIT).map((block) => `- ${block.length > 400 ? `${block.slice(0, 400)} …` : block}`),
        ...(code.length > CODE_DIFF_LIMIT ? [`- … ${code.length - CODE_DIFF_LIMIT} more`] : []),
      );
    }
    return lines.join('\n');
  });
  return [
    '# Overlay prose diffs',
    '',
    `${diffs.length} items keep their WordPress body because its prose differs from the 11ty markdown.`,
    'To take the 11ty body instead, add `"<WordPress id>": "11ty"` to scripts/overlay/overrides.json.',
    'In the diffs, [-…-] is only in WordPress and {+…+} is only in 11ty.',
    '',
    sections.join('\n\n'),
    '',
  ].join('\n');
}
