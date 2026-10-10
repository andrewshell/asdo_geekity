/**
 * D2: which body an item keeps. The 11ty markdown wins when it still says
 * what WordPress says and links where WordPress links; WordPress wins when
 * the prose or a link destination moved on, and Andrew reviews the diff.
 */
import { mapFences } from './rewrite.mjs';
import { decodeEntities, htmlText, markdownText, sameCode, sameLinks } from './text.mjs';

/**
 * @typedef {import('./text.mjs').Text} Text
 * @typedef {{ source: 'importer' }
 *   | { source: 'filtered' }
 *   | { source: '11ty', match: 'text' | 'code-only' | 'override' | 'draft' }
 *   | { source: 'wordpress', match: 'prose-diff' | 'link-diff', codeAlsoDiffers: boolean }
 *   | { source: 'wordpress', match: 'override' }} BodyDecision
 * @typedef {{ kind: 'markdown', markdown: string } | { kind: 'html', html: string }} WordPressBody
 */

// Markdown constructs. Jetpack stores the HTML source for posts written in
// the HTML editor, which has none of them.
const MARKDOWN = /`[^`\n]+`|\]\(|\*\*|^#{1,6} |^\s*(?:[-*+]|\d+\.) |^```|^> |^\[[^\]]+\]: /m;

/**
 * The WordPress body to compare against: the Jetpack Markdown source when the
 * item was written in markdown, otherwise the exported HTML.
 *
 * Jetpack stores fenced code HTML-escaped and unescapes it when it renders;
 * every fence in the export renders to WordPress's own HTML once unescaped.
 * @param {import('./sources.mjs').Sources} sources
 * @returns {WordPressBody}
 */
export function wordpressBody(sources, wpId) {
  const filtered = sources.filtered.get(wpId)?.markdown;
  if (filtered !== undefined && MARKDOWN.test(filtered)) {
    return { kind: 'markdown', markdown: mapFences(filtered.replace(/\r\n?/g, '\n'), decodeEntities) };
  }
  return { kind: 'html', html: /** @type {import('./sources.mjs').WxrItem} */ (sources.wxr.get(wpId)).html };
}

/**
 * @param {WordPressBody} body
 * @param {(source: string) => string} rewriteLinks the link rewrites the written body gets
 * @returns {Text}
 */
export function wordpressText(body, rewriteLinks) {
  return body.kind === 'markdown' ? markdownText(rewriteLinks(body.markdown)) : htmlText(rewriteLinks(body.html));
}

/**
 * @param {{ wordpress: WordPressBody, eleventy: Text | undefined, override: '11ty' | 'wordpress' | undefined,
 *   wordpressText: Text }} input
 * @returns {BodyDecision}
 */
export function decideBody({ wordpress, eleventy, override, wordpressText: wp }) {
  if (eleventy === undefined) return wordpress.kind === 'markdown' ? { source: 'filtered' } : { source: 'importer' };
  if (override === '11ty') return { source: '11ty', match: 'override' };
  if (override === 'wordpress') return { source: 'wordpress', match: 'override' };
  const codeEqual = sameCode(wp, eleventy);
  if (wp.prose !== eleventy.prose) return { source: 'wordpress', match: 'prose-diff', codeAlsoDiffers: !codeEqual };
  if (!sameLinks(wp, eleventy)) return { source: 'wordpress', match: 'link-diff', codeAlsoDiffers: !codeEqual };
  return { source: '11ty', match: codeEqual ? 'text' : 'code-only' };
}

/**
 * `wp-content/uploads` links, on the site, on staging or root-relative, as `/uploads/` paths
 * to the original file rather than a resized variant. Validation fails the run
 * if that original is not in content/uploads.
 */
export function uploadsUrl(url) {
  const match = url.match(/^(?:https?:\/\/(?:staging\.)?andrewshell\.org)?\/wp-content\/uploads\/([^?#]+)/i);
  if (match === null) return undefined;
  return `/uploads/${match[1].replace(/-(?:\d+x\d+|scaled)(?=\.\w+$)/, '')}`;
}
