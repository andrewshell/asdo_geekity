import { diffArrays, diffWords } from 'diff';
import MarkdownIt from 'markdown-it';
import markdownItFootnote from 'markdown-it-footnote';

// The 11ty site's markdown configuration.
const markdown = new MarkdownIt({ html: true }).use(markdownItFootnote);

export function renderMarkdown(source) {
  return markdown.render(source);
}

/** @typedef {{ prose: string, code: string[] }} Text */

const BLOCK_TAGS =
  'address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|ol|p|section|table|tbody|td|tfoot|th|thead|tr|ul';

/**
 * What a reader reads in a rendered body: its prose, and its code blocks
 * separately, so a body whose prose matches can still be told apart by its code.
 * Link targets, markup and typography are not text; video embeds are a token.
 * @returns {Text}
 */
export function htmlText(html) {
  const code = [];
  const withoutCode = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => {
      code.push(collapse(decodeEntities(inner.replace(/<[^>]*>/g, ''))));
      return ' ';
    })
    .replace(/<iframe\b[^>]*\bsrc=(["'])(.*?)\1[^>]*>[\s\S]*?<\/iframe>/gi, ' $2 ')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ');
  const prose = decodeEntities(
    withoutCode.replace(new RegExp(`</?(?:${BLOCK_TAGS})\\b[^>]*>`, 'gi'), ' ').replace(/<[^>]*>/g, ''),
  );
  return { prose: foldProse(prose), code };
}

export function markdownText(source) {
  return htmlText(renderMarkdown(source));
}

const VIDEO_URLS = [
  /https?:\/\/(?:www\.)?(?:youtube(?:-nocookie)?\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([\w-]{11})\S*/g,
  /https?:\/\/(?:player\.)?vimeo\.com\/(?:video\/)?(\d+)\S*/g,
];

function foldProse(text) {
  let folded = text
    .replace(/[‘’′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/…/g, '...')
    .replace(/ /g, ' ');
  for (const pattern of VIDEO_URLS) folded = folded.replace(pattern, ' [video:$1] ');
  return collapse(folded);
}

function collapse(text) {
  return text.replace(/\s+/g, ' ').trim();
}

export function decodeEntities(text) {
  return text.replace(/&([a-z#][a-z0-9]{1,31});/gi, (entity) => markdown.utils.unescapeAll(entity));
}

/** @param {Text} a @param {Text} b */
export function sameCode(a, b) {
  return a.code.length === b.code.length && a.code.every((block, index) => block === b.code[index]);
}

/**
 * A skimmable word diff: changed words as [-old-]{+new+}, with a few words of
 * context either side and long unchanged runs collapsed to an ellipsis.
 */
export function wordDiff(before, after, context = 8) {
  const parts = diffWords(before, after);
  const out = [];
  parts.forEach((part, index) => {
    if (part.added) out.push(`{+${part.value.trim()}+}`);
    else if (part.removed) out.push(`[-${part.value.trim()}-]`);
    else {
      const words = part.value.trim().split(' ').filter(Boolean);
      const first = index === 0;
      const last = index === parts.length - 1;
      const keepHead = first ? 0 : context;
      const keepTail = last ? 0 : context;
      if (words.length <= keepHead + keepTail) out.push(words.join(' '));
      else {
        if (keepHead > 0) out.push(words.slice(0, keepHead).join(' '));
        out.push('\n…\n');
        if (keepTail > 0) out.push(words.slice(-keepTail).join(' '));
      }
    }
  });
  return out
    .join(' ')
    .replace(/ ?\n…\n ?/g, '\n…\n')
    .replace(/^\n…\n|\n…\n$/g, '')
    .trim();
}

/**
 * The code blocks that differ: each changed WordPress block word-diffed
 * against the 11ty block in its place, and blocks only one side has.
 */
export function codeDiff(before, after) {
  const out = [];
  const parts = diffArrays(before, after);
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (!part.removed && !part.added) continue;
    const removed = part.removed ? part.value : [];
    const added = part.removed && parts[index + 1]?.added ? parts[(index += 1)].value : part.added ? part.value : [];
    const paired = Math.min(removed.length, added.length);
    for (let block = 0; block < paired; block += 1) out.push(wordDiff(removed[block], added[block], 5).replace(/\n…\n/g, ' … '));
    for (const block of removed.slice(paired)) out.push(`[-${block}-]`);
    for (const block of added.slice(paired)) out.push(`{+${block}+}`);
  }
  return out;
}
