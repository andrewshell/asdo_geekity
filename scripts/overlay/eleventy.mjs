/**
 * The 11ty blog's side of the migration: which 11ty document an imported item
 * is, the D1 drafts that never reached WordPress, and turning an 11ty body
 * and its front matter into what Geekity reads.
 */
import { mapOutsideCode, rewriteLinks, siteRelative } from './rewrite.mjs';

const BLOG_ESSAY_GUID = 'https://blog.andrewshell.org/essays/';
// Posts that came over from 11ty without a blog.andrewshell.org guid, by
// WordPress id. Post 307's WordPress slug spells Aura.Di differently.
const ELEVENTY_SLUG_BY_ID = new Map([
  [290, 'symfony-forms-and-radar-part-1'],
  [297, 'symfony-forms-and-radar-part-2'],
  [307, 'lazyarray-officially-part-of-auradi'],
  [379, 'nofollow-links'],
]);
// D1 rows for documents WordPress already has.
const D1_SKIPPED_SLUGS = [
  'symfony-forms-and-radar-part-1',
  'symfony-forms-and-radar-part-2',
  'nofollow-links',
  'unified-theory-of-goal-setting',
  'lazyarray-officially-part-of-auradi',
];
export const D1_DRAFT_COUNT = 58;
// Essays whose 11ty URL leads somewhere other than the Caddy map says.
const LINK_OVERRIDES = new Map([
  ['/essays/unified-theory-of-goal-setting/', '/notes/unified-theory-of-goal-setting/'],
  ['/essays/lazyarray-officially-part-of-auradi/', '/2016/10/lazyarray-officially-part-of-aura-di/'],
  // A typo in the 11ty source that WordPress's slug guessing rescued.
  ['/2020-10/18/re-thinking-blogs/', '/2020/10/re-thinking-blogs/'],
]);

/**
 * @typedef {import('./sources.mjs').Sources} Sources
 * @typedef {import('./sources.mjs').EleventyDoc} EleventyDoc
 */

/**
 * The 11ty copy of an imported document, if it has one.
 * @param {Sources} sources
 * @returns {EleventyDoc | undefined}
 */
export function eleventyCopy(sources, wpId, front) {
  if (typeof front.guid === 'string' && front.guid.startsWith(BLOG_ESSAY_GUID)) {
    return sources.eleventy.get(`essays/${front.guid.slice(BLOG_ESSAY_GUID.length).replace(/\/$/, '')}`);
  }
  const slug = ELEVENTY_SLUG_BY_ID.get(wpId);
  if (slug !== undefined) return sources.eleventy.get(`essays/${slug}`);
  const page = String(front.permalink).match(/^\/notes\/([^/]+)\/$/);
  if (page !== null) return sources.eleventy.get(`notes/${page[1]}`);
  return undefined;
}

/** @param {Sources} sources */
export function d1Rows(sources) {
  const rows = sources.d1.filter((row) => !D1_SKIPPED_SLUGS.includes(row.slug));
  if (rows.length !== D1_DRAFT_COUNT) throw new Error(`expected ${D1_DRAFT_COUNT} D1 drafts, the list has ${rows.length}`);
  return rows;
}

/** An 11ty date as the importer writes one: `2024-05-29T16:58:44Z`. */
export function isoDate(value) {
  return new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

const siteDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Chicago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** `YYYY-MM-DD` in the site's time zone, which is how the importer names post files. */
export function localDay(value) {
  return siteDay.format(new Date(value));
}

/**
 * Where a link to the 11ty blog points now, as a root-relative URL: the
 * blog.andrewshell.org redirect for its path. In an 11ty body a root-relative
 * link is a blog path too; in a WordPress body only `/essays/<slug>/` is.
 * Undefined when the link is not one of these.
 * @param {Sources} sources
 * @param {'eleventy' | 'wordpress'} body
 * @returns {{ url: string, note?: string } | { unresolved: string } | undefined}
 */
export function legacyLink(sources, url, body) {
  const match = url.match(/^(https?:\/\/blog\.andrewshell\.org)?(\/[^#?\s]*)([?#].*)?$/i);
  if (match === null) return undefined;
  const [, host, path, suffix = ''] = match;
  const isEssay = /^\/essays\/[^/]+\/?$/.test(path);
  if (host === undefined && body === 'wordpress' && !isEssay) return undefined;
  if (path.startsWith('/uploads/')) return { url: path + suffix };
  const key = path.endsWith('/') || /\.\w+$/.test(path) ? path : `${path}/`;
  const target =
    LINK_OVERRIDES.get(key) ??
    sources.caddy.get(key) ??
    sources.d1.find((row) => `/essays/${row.slug}/` === key)?.target;
  if (target === undefined) return host !== undefined || isEssay ? { unresolved: url } : undefined;
  return target === '/' && key !== '/'
    ? { url: target + suffix, note: `${url} redirects to the home page` }
    : { url: target + suffix };
}

/**
 * An 11ty body with its video shortcodes as bare URLs, each in its own
 * paragraph, the way Geekity embeds them, and WordPress `[gallery]` lines
 * dropped: 11ty printed them as text and their images are gone.
 * @param {EleventyDoc} doc
 * @param {(text: string) => void} fail
 */
export function eleventyShortcodes(doc, fail) {
  return mapOutsideCode(doc.body, (prose) =>
    prose
      .replace(/[ \t]*\{%-?\s*(\w+)\s+"([^"]*)"\s*-?%\}[ \t]*/g, (all, name, url) => {
        if (name === 'youtube') return `\n\n${url}\n\n`;
        if (name === 'vimeo') {
          const id = url.match(/vimeo\.com\/(?:video\/)?(\d+)/)?.[1];
          if (id !== undefined) return `\n\nhttps://vimeo.com/${id}\n\n`;
        }
        fail(`${doc.kind}/${doc.file}: unsupported shortcode ${all.trim()}`);
        return all;
      })
      .replace(/^\[gallery [^\]]*\]$/gm, '')
      .replace(/\n{3,}/g, '\n\n'),
  );
}

/**
 * An 11ty body as Geekity markdown: shortcodes as above, 11ty-era links
 * pointing at their final URLs, site links root-relative, and `img/` images
 * moved under /uploads/.
 * @param {Sources} sources
 * @param {EleventyDoc} doc
 * @param {{ placeImage: (doc: EleventyDoc, url: string) => string | undefined, upload: (url: string) => string,
 *   note: (text: string) => void, fail: (text: string) => void }} context
 */
export function eleventyBody(sources, doc, context) {
  return rewriteLinks(eleventyShortcodes(doc, context.fail), (url) => {
    const image = context.placeImage(doc, url);
    if (image !== undefined) return image;
    const moved = followLegacyLink(sources, url, 'eleventy', context) ?? url;
    const relative = siteRelative(moved) ?? moved;
    return relative.startsWith('/uploads/') ? context.upload(relative) : relative;
  });
}

/** Rewrites one link through {@link legacyLink}, noting what can't be resolved. */
export function followLegacyLink(sources, url, body, context) {
  const link = legacyLink(sources, url, body);
  if (link === undefined) return undefined;
  if ('unresolved' in link) {
    context.note(`unresolved link ${link.unresolved}`);
    return undefined;
  }
  if (link.note !== undefined) context.note(link.note);
  return link.url;
}

const OWN_SUBSTACK = 'https://andrewshell.substack.com/';

/**
 * The 11ty front matter keys Geekity reads, mapped to its names; the rest are
 * reported so nothing is dropped silently.
 * @param {EleventyDoc} doc
 * @param {{ upload: (url: string) => string, bytes: (url: string) => number | undefined,
 *   alt: (path: string, alt: string) => void, note: (text: string) => void }} context
 */
export function carryOver(doc, context) {
  const front = doc.front;
  const carried = {};
  // Copies on Andrew's own Substack are being unpublished, so this site is
  // their canonical home (2026-10-18). Guest posts elsewhere keep theirs.
  if (typeof front.canonical_href === 'string' && !front.canonical_href.startsWith(OWN_SUBSTACK)) {
    carried.canonical_href = front.canonical_href;
    // Core doesn't read canonical_name yet (TASK-316) but keeps it, so it is in place when that lands.
    if (typeof front.canonical_name === 'string') carried.canonical_name = front.canonical_name;
  }
  if (front.enclosure !== undefined) {
    const { url, size, type } = /** @type {Record<string, string>} */ (front.enclosure);
    const upload = context.upload(url);
    const bytes = context.bytes(upload);
    if (bytes !== Number(size)) context.note(`11ty enclosure size ${size} but the file is ${bytes} bytes`);
    carried.enclosure = { url: upload, type, length: bytes ?? Number(size) };
    if (type === 'audio/mp3') context.note('enclosure type audio/mp3 is non-standard');
  }
  if (typeof front.image === 'string') {
    carried.image = context.upload(front.image);
    if (typeof front.imagealt === 'string') context.alt(carried.image, front.imagealt);
  }
  if (front.imagecap !== undefined) context.note(`imagecap not carried: ${front.imagecap}`);
  if (front.updated !== undefined) context.note(`11ty updated not carried: ${isoDate(front.updated)}`);
  return carried;
}
