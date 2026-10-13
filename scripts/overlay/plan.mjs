import { decideBody, uploadsUrl, wordpressBody, wordpressText } from './d2.mjs';
import { parseDocument, serializeDocument, serializeJson } from './document.mjs';
import {
  carryOver,
  d1Rows,
  eleventyBody,
  eleventyCopy,
  followLegacyLink,
  isoDate,
  localDay,
} from './eleventy.mjs';
import { rewriteLinks, siteRelative, textOutsideCode } from './rewrite.mjs';
import { markdownText, sameLinks } from './text.mjs';
import { uploadPath, uploadReferences } from './validate.mjs';

/**
 * @typedef {import('./document.mjs').Doc} Doc
 * @typedef {import('./sources.mjs').Sources} Sources
 * @typedef {import('./sources.mjs').EleventyDoc} EleventyDoc
 * @typedef {ReturnType<import('./assets.mjs').createAssets>} Assets
 * @typedef {import('./d2.mjs').BodyDecision} BodyDecision
 * @typedef {import('./d2.mjs').WordPressBody} WordPressBody
 * @typedef {import('./text.mjs').Text} Text
 * @typedef {{ wordpress: WordPressBody, wordpressText: Text, eleventyText: Text | undefined }} Comparison
 * @typedef {{
 *   path: string,
 *   wpId: number | undefined,
 *   origin: 'import' | 'd1' | 'note',
 *   doc: Doc,
 *   eleventy: EleventyDoc | undefined,
 *   comparison: Comparison | undefined,
 *   decision: BodyDecision,
 *   notes: string[],
 * }} Item
 * @typedef {{ path: string, text: string, swapped: boolean }} Write
 * @typedef {{ wpId: number, title: string, path: string, permalink: string, match: 'prose-diff' | 'link-diff',
 *   wordpress: Text, eleventy: Text, codeAlsoDiffers: boolean }} BodyDiff
 * @typedef {{ writes: Write[], rows: string[][], diffs: BodyDiff[], failures: string[], unmatched: string[] }} Plan
 */

const CONTACT_PAGE = 'pages/contact.md';
const SEARCH_PAGE_ID = 183;
const ESSAYS_PAGE_ID = 180;
const HOME_PAGE_ID = 238;
// The home page's HTML leaned on asdo-theme's CSS: a --spacing-4 variable and a
// .circle class that Paper doesn't have. Spelled out inline, the photo keeps its
// gap and its circle.
const HOME_PAGE_STYLE_FIXES = [
  ['gap: var(--spacing-4); margin-bottom: var(--spacing-4);', 'gap: 1.5rem; margin-bottom: 1.5rem;'],
  ['<img class="circle u-photo" style="width: 500px;"', '<img class="circle u-photo" style="width: 500px; border-radius: 50%;"'],
];
const MEDIA_PATH = '_data/media.json';
/**
 * Posts that become photo posts (Andrew, 2026-10-10): the photo moves to front
 * matter, and `drop` lists the body paragraphs it replaces.
 */
const PHOTO_POSTS = new Map([
  [813, {
    photo: {
      url: '/uploads/2026/08/img_8587-1.jpg',
      alt: 'Andrew smiling in a selfie at WordCamp US, wearing a black I ♥ RSS t-shirt and a #WCUS lanyard.',
    },
    drop: ['![](/uploads/2026/08/img_8587-1.jpg)', 'Andrew at WordCamp US'],
  }],
]);
/** 11ty notes that never reached WordPress, restored as draft pages (Andrew, 2026-10-10). */
const DRAFT_NOTES = ['how-to-docker-caddy'];

/**
 * Applied to every item, in this order, after its body is chosen. Each one
 * edits `item.doc` in place.
 * @type {((item: Item, context: Context, failures: string[]) => void)[]}
 */
const TRANSFORMS = [
  function dropGeneralCategory(item) {
    const categories = item.doc.front.categories;
    if (Array.isArray(categories)) item.doc.front.categories = categories.filter((name) => name !== 'General');
  },
  function contactForm(item) {
    if (item.path === CONTACT_PAGE) item.doc.front.contact = true;
  },
  function retireSearchPage(item) {
    if (item.wpId === SEARCH_PAGE_ID) item.doc.front.draft = true;
  },
  // asdo-theme drew /essays/ as every post grouped by month, which is core's archive page.
  function homePageStyles(item) {
    if (item.wpId !== HOME_PAGE_ID) return;
    for (const [from, to] of HOME_PAGE_STYLE_FIXES) item.doc.body = item.doc.body.replace(from, to);
  },
  function essaysArchive(item) {
    if (item.wpId === ESSAYS_PAGE_ID) item.doc.front.archive = true;
  },
  function photoPost(item, context, failures) {
    const spec = item.wpId === undefined ? undefined : PHOTO_POSTS.get(item.wpId);
    if (spec === undefined) return;
    const paragraphs = item.doc.body.split(/\n{2,}/);
    const missing = spec.drop.filter((text) => !paragraphs.includes(text));
    if (missing.length > 0 && !('photo' in item.doc.front)) {
      failures.push(`${item.path}: photo post paragraphs not found: ${missing.join(' | ')}`);
      return;
    }
    item.doc.front.photo = [spec.photo];
    item.doc.body = paragraphs.filter((text) => !spec.drop.includes(text)).join('\n\n');
  },
  function eleventyFrontMatter(item, context) {
    if (item.eleventy === undefined) return;
    Object.assign(
      item.doc.front,
      carryOver(item.eleventy, {
        upload: (url) => {
          const relative = context.upload(url.replace(/^https?:\/\/(?:blog\.)?andrewshell\.org(?=\/uploads\/)/, ''));
          context.assets.ensure(uploadPath(relative));
          return relative;
        },
        bytes: (url) => context.assets.size(uploadPath(url)),
        alt: (url, alt) => context.addAlt(item, uploadPath(url), alt),
        note: (text) => item.notes.push(text),
      }),
    );
  },
];

/**
 * @typedef {{ sources: Sources, assets: Assets, media: Record<string, { alt: string }>,
 *   addAlt: (item: Item, path: string, alt: string) => void, upload: (url: string) => string }} Context
 */

/**
 * @param {Sources} sources
 * @param {{ files: Map<string, string>, media: Record<string, { alt: string }> }} content
 * @param {Assets} assets
 * @returns {Plan}
 */
export function buildPlan(sources, content, assets) {
  const failures = [];
  const media = structuredClone(content.media);
  /** @type {Context} */
  const context = {
    sources,
    assets,
    media,
    addAlt(item, path, alt) {
      if (media[path] === undefined) media[path] = { alt };
      else if (media[path].alt !== alt) item.notes.push(`media.json already has alt for ${path}: ${media[path].alt}`);
    },
    upload(url) {
      const path = uploadPath(url);
      const resolved = assets.resolve(path);
      return resolved === path ? url : `/uploads/${resolved}`;
    },
  };

  const items = [...importedItems(context, content, failures), ...d1Items(sources), ...noteDraftItems(sources)];
  for (const item of items) {
    item.doc.body = chosenBody(item, context, failures);
    for (const transform of TRANSFORMS) transform(item, context, failures);
    if (swapsBody(item)) {
      const tags = leftoverTags(item.doc.body);
      if (tags.length > 0) item.notes.push(`HTML tags left in body: ${tags.join(', ')}`);
    }
  }

  for (const item of items) for (const ref of uploadReferences(item.doc)) assets.ensure(ref);

  const writes = items.map((item) => ({
    path: item.path,
    text: serializeDocument(item.doc),
    swapped: swapsBody(item),
  }));
  writes.push({ path: MEDIA_PATH, text: serializeJson(media), swapped: false });
  const rows = items
    .map((item) => [
      item.path,
      String(item.wpId ?? ''),
      item.origin,
      item.decision.source,
      'match' in item.decision ? item.decision.match : '',
      item.notes.join('; '),
    ])
    .sort((a, b) => a[0].localeCompare(b[0]));
  const matched = new Set(items.map((item) => item.eleventy));
  const unmatched = [...sources.eleventy.values()]
    .filter((doc) => !matched.has(doc))
    .map((doc) => `${doc.kind}/${doc.file}`);
  const diffs = items.flatMap((item) =>
    item.decision.source === 'wordpress' && item.decision.match !== 'override'
      ? [{
          wpId: /** @type {number} */ (item.wpId),
          title: String(item.doc.front.title ?? ''),
          path: item.path,
          permalink: String(item.doc.front.permalink),
          match: item.decision.match,
          wordpress: item.comparison.wordpressText,
          eleventy: item.comparison.eleventyText,
          codeAlsoDiffers: item.decision.codeAlsoDiffers,
        }]
      : [],
  ).sort((a, b) => a.wpId - b.wpId);
  return { writes, rows, diffs, failures: [...failures, ...assets.failures], unmatched };
}

/** Whether the written body is something other than what the importer wrote. @param {Item} item */
function swapsBody(item) {
  if (item.decision.source === 'wordpress') return item.comparison?.wordpress.kind === 'markdown';
  return item.decision.source !== 'importer';
}

/**
 * The body a decision picks. A body the importer wrote stays in the file as
 * it is, so it must still be the importer's: a file an earlier run swapped
 * can't be turned back without the import.
 * @param {Item} item
 */
function chosenBody(item, context, failures) {
  const { decision, comparison } = item;
  const note = (text) => item.notes.push(text);
  if (decision.source === '11ty') {
    return eleventyBody(context.sources, /** @type {EleventyDoc} */ (item.eleventy), {
      placeImage: (doc, url) => placeImage(context.assets.place, doc, url),
      upload: context.upload,
      note,
      fail: (text) => failures.push(text),
    });
  }
  if (comparison?.wordpress.kind === 'markdown' && decision.source !== 'importer') {
    return wordpressLinks(context.sources, comparison.wordpress.markdown, note);
  }
  const body = wordpressLinks(context.sources, item.doc.body, note);
  // Only an item with an 11ty copy can have been swapped. Links count too: a
  // body swapped for a link-diff item has the same prose.
  const held = markdownText(body);
  if (item.eleventy !== undefined && comparison !== undefined && (held.prose !== comparison.wordpressText.prose || !sameLinks(held, comparison.wordpressText))) {
    failures.push(
      `${item.path} no longer holds the importer's body (an earlier overlay run swapped it). ` +
        'Delete the file, rerun the import, then rerun the overlay.',
    );
  }
  return body;
}

/**
 * A WordPress body's links as the overlay writes them: uploads at their
 * original file, 11ty essay links at their final URL, site links root-relative.
 */
function wordpressLinks(sources, body, note) {
  return rewriteLinks(body, (url) => {
    const upload = uploadsUrl(url) ?? url;
    const moved = followLegacyLink(sources, upload, 'wordpress', { note }) ?? upload;
    return siteRelative(moved) ?? moved;
  });
}

/** HTML element names outside code, for the report. */
function leftoverTags(body) {
  const names = [...textOutsideCode(body).matchAll(/<\/?([a-z][a-z0-9-]*)\b[^>]*>/gi)].map((match) => match[1].toLowerCase());
  return [...new Set(names)].sort();
}

function decisionNotes(item) {
  const { decision, comparison } = item;
  if (decision.source === '11ty' && decision.match === 'code-only') return ['code blocks differ from WordPress; 11ty code kept'];
  if (decision.source !== 'wordpress') return [];
  const body = comparison?.wordpress.kind === 'markdown' ? 'Jetpack Markdown body' : "importer's body";
  if (decision.match === 'override') return [`override to WordPress: ${body}`];
  if (decision.match === 'link-diff') {
    return [
      `link destinations differ from 11ty: ${body}, see overlay-diffs.md`,
      ...(decision.codeAlsoDiffers ? ['code also differs'] : []),
    ];
  }
  return [
    `prose differs from 11ty: ${body}, see overlay-diffs.md`,
    ...(decision.codeAlsoDiffers ? ['code also differs: probably WordPress prose with 11ty code, a hand merge'] : []),
  ];
}

/** @param {Context} context @returns {Item[]} */
function importedItems(context, content, failures) {
  const { sources } = context;
  const idByPath = new Map([...sources.pathById].map(([id, path]) => [path, id]));
  return [...content.files].flatMap(([path, text]) => {
    const wpId = idByPath.get(path);
    if (wpId === undefined) return [];
    const doc = parseDocument(text, path);
    const eleventy = eleventyCopy(sources, wpId, doc.front);
    const override = sources.overrides[String(wpId)];
    if (override !== undefined && (eleventy === undefined || !['11ty', 'wordpress'].includes(override))) {
      failures.push(`override ${JSON.stringify(override)} for ${wpId}: it needs "11ty" or "wordpress" and an 11ty copy`);
    }
    /** @type {Item} */
    const item = { path, wpId, origin: 'import', doc, eleventy, comparison: undefined, decision: { source: 'importer' }, notes: [] };
    if (eleventy === undefined && !sources.filtered.has(wpId)) return [item];
    const wordpress = wordpressBody(sources, wpId);
    // Both sides with the link rewrites their written body would get, but
    // without placing anything: the item may not take the 11ty body.
    const ignore = () => {};
    const comparison = {
      wordpress,
      wordpressText: wordpressText(wordpress, (body) => wordpressLinks(sources, body, ignore)),
      eleventyText:
        eleventy === undefined
          ? undefined
          : markdownText(
              eleventyBody(sources, eleventy, {
                placeImage: (doc, url) => placeImage((source, path) => `/uploads/${context.assets.locate(source, path)}`, doc, url),
                upload: context.upload,
                note: ignore,
                fail: ignore,
              }),
            ),
    };
    item.comparison = comparison;
    item.decision = decideBody({ wordpress, wordpressText: comparison.wordpressText, eleventy: comparison.eleventyText, override });
    item.notes.push(...decisionNotes(item));
    return [item];
  });
}

/** @returns {Item[]} */
function d1Items(sources) {
  return d1Rows(sources).map((row) => {
    const eleventy = sources.eleventy.get(`essays/${row.slug}`);
    if (eleventy === undefined) throw new Error(`D1 row ${row.file} has no 11ty essay`);
    const target = sources.caddy.get(`/essays/${row.slug}/`);
    if (target !== row.target) throw new Error(`D1 ${row.slug}: list says ${row.target}, Caddy says ${target}`);
    return {
      path: `posts/${localDay(eleventy.front.date)}-${row.slug}.md`,
      wpId: undefined,
      origin: 'd1',
      doc: {
        front: {
          title: eleventy.front.title,
          date: isoDate(eleventy.front.date),
          permalink: row.target,
          draft: true,
          author: 'andrew',
          guid: `https://blog.andrewshell.org/essays/${row.slug}/`,
          migrated: true,
        },
        body: '',
      },
      eleventy,
      comparison: undefined,
      decision: { source: '11ty', match: 'draft' },
      notes: [],
    };
  });
}

/** @returns {Item[]} */
function noteDraftItems(sources) {
  return DRAFT_NOTES.map((slug) => {
    const eleventy = sources.eleventy.get(`notes/${slug}`);
    if (eleventy === undefined) throw new Error(`draft note ${slug} has no 11ty note`);
    return {
      path: `pages/${slug}.md`,
      wpId: undefined,
      origin: 'note',
      doc: {
        front: { title: eleventy.front.title, permalink: `/notes/${slug}/`, draft: true, author: 'andrew', migrated: true },
        body: '',
      },
      eleventy,
      comparison: undefined,
      decision: { source: '11ty', match: 'draft' },
      notes: [],
    };
  });
}

const IMAGE_FOLDERS =/^(?:(img)|\/(essays|notes)\/img)\/([^/?#]+)$/;

/**
 * Moves an 11ty `img/` image under /uploads/ by the document's month.
 * @param {(source: string, path: string) => string} place
 */
function placeImage(place, doc, url) {
  const match = url.match(IMAGE_FOLDERS);
  if (match === null) return undefined;
  const kind = match[2] ?? doc.kind;
  const file = decodeURIComponent(match[3]);
  const month = localDay(doc.front.date).slice(0, 7).replace('-', '/');
  return place(`${doc.root}/content/${kind}/img/${file}`, `${month}/${file}`);
}
