import { decideBody, uploadsUrl, wordpressBody, wordpressText } from './d2.mjs';
import { parseDocument, serializeDocument, serializeJson } from './document.mjs';
import {
  carryOver,
  d1Rows,
  eleventyBody,
  eleventyCopy,
  eleventyShortcodes,
  followLegacyLink,
  isoDate,
  localDay,
} from './eleventy.mjs';
import { relativizeSiteLinks, rewriteLinks, textOutsideCode } from './rewrite.mjs';
import { markdownText } from './text.mjs';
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
 *   origin: 'import' | 'd1',
 *   doc: Doc,
 *   eleventy: EleventyDoc | undefined,
 *   comparison: Comparison | undefined,
 *   decision: BodyDecision,
 *   notes: string[],
 * }} Item
 * @typedef {{ path: string, text: string, swapped: boolean }} Write
 * @typedef {{ wpId: number, title: string, path: string, permalink: string,
 *   wordpress: Text, eleventy: Text, codeAlsoDiffers: boolean }} ProseDiff
 * @typedef {{ writes: Write[], rows: string[][], diffs: ProseDiff[], failures: string[], unmatched: string[] }} Plan
 */

const CONTACT_PAGE = 'pages/contact.md';
const SEARCH_PAGE_ID = 183;
const MEDIA_PATH = '_data/media.json';

/**
 * Applied to every item, in this order, after its body is chosen. Each one
 * edits `item.doc` in place.
 * @type {((item: Item, context: Context) => void)[]}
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
  function eleventyFrontMatter(item, context) {
    if (item.eleventy === undefined) return;
    Object.assign(
      item.doc.front,
      carryOver(item.eleventy, {
        upload: (url) => {
          const relative = url.replace(/^https?:\/\/(?:blog\.)?andrewshell\.org(?=\/uploads\/)/, '');
          context.assets.ensure(uploadPath(relative));
          return relative;
        },
        alt: (url, alt) => context.addAlt(item, uploadPath(url), alt),
        note: (text) => item.notes.push(text),
      }),
    );
    const enclosure = item.doc.front.enclosure;
    if (enclosure !== undefined) {
      const bytes = context.assets.size(uploadPath(enclosure.url));
      if (bytes !== enclosure.length) item.notes.push(`enclosure length ${enclosure.length} but the file is ${bytes} bytes`);
    }
  },
  function legacyEssayLinks(item, context) {
    if (item.decision.source === '11ty') return;
    item.doc.body = rewriteLinks(item.doc.body, (url) =>
      followLegacyLink(context.sources, url, 'wordpress', { note: (text) => item.notes.push(text) }),
    );
  },
  function rootRelativeLinks(item) {
    item.doc.body = relativizeSiteLinks(item.doc.body);
  },
];

/**
 * @typedef {{ sources: Sources, assets: Assets, media: Record<string, { alt: string }>,
 *   addAlt: (item: Item, path: string, alt: string) => void }} Context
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
  };

  const items = [...importedItems(sources, content, failures), ...d1Items(sources)];
  for (const item of items) {
    item.doc.body = chosenBody(item, context, failures);
    for (const transform of TRANSFORMS) transform(item, context);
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
    item.decision.source === 'wordpress' && item.decision.match === 'prose-diff'
      ? [{
          wpId: /** @type {number} */ (item.wpId),
          title: String(item.doc.front.title ?? ''),
          path: item.path,
          permalink: String(item.doc.front.permalink),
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
      placeImage: (doc, url) => placeImage(context.assets, doc, url),
      note,
      fail: (text) => failures.push(text),
    });
  }
  if (comparison?.wordpress.kind === 'markdown' && decision.source !== 'importer') {
    return rewriteLinks(comparison.wordpress.markdown, uploadsUrl);
  }
  if (comparison !== undefined && markdownText(item.doc.body).prose !== comparison.wordpressText.prose) {
    failures.push(
      `${item.path} no longer holds the importer's body (an earlier overlay run swapped it). ` +
        'Delete the file, rerun the import, then rerun the overlay.',
    );
  }
  return item.doc.body;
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
  return [
    `prose differs from 11ty: ${body}, see overlay-diffs.md`,
    ...(decision.codeAlsoDiffers ? ['code also differs: probably WordPress prose with 11ty code, a hand merge'] : []),
  ];
}

/** @returns {Item[]} */
function importedItems(sources, content, failures) {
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
    const comparison = {
      wordpress,
      wordpressText: wordpressText(wordpress),
      eleventyText: eleventy === undefined ? undefined : markdownText(eleventyShortcodes(eleventy, () => {})),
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

const IMAGE_FOLDERS = /^(?:(img)|\/(essays|notes)\/img)\/([^/?#]+)$/;

/** Moves an 11ty `img/` image under /uploads/ by the document's month. */
function placeImage(assets, doc, url) {
  const match = url.match(IMAGE_FOLDERS);
  if (match === null) return undefined;
  const kind = match[2] ?? doc.kind;
  const file = decodeURIComponent(match[3]);
  const month = localDay(doc.front.date).slice(0, 7).replace('-', '/');
  return assets.place(`${doc.root}/content/${kind}/img/${file}`, `${month}/${file}`);
}
