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
import { relativizeSiteLinks, rewriteLinks } from './rewrite.mjs';
import { uploadPath, uploadReferences } from './validate.mjs';

/**
 * @typedef {import('./document.mjs').Doc} Doc
 * @typedef {import('./sources.mjs').Sources} Sources
 * @typedef {import('./sources.mjs').EleventyDoc} EleventyDoc
 * @typedef {ReturnType<import('./assets.mjs').createAssets>} Assets
 * @typedef {{ source: 'importer' }
 *   | { source: '11ty', match: 'draft' }} BodyDecision
 * @typedef {{
 *   path: string,
 *   wpId: number | undefined,
 *   origin: 'import' | 'd1',
 *   doc: Doc,
 *   eleventy: EleventyDoc | undefined,
 *   decision: BodyDecision,
 *   notes: string[],
 * }} Item
 * @typedef {{ path: string, text: string, swapped: boolean }} Write
 * @typedef {{ writes: Write[], rows: string[][], failures: string[], unmatched: string[] }} Plan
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

  const items = [...importedItems(sources, content), ...d1Items(sources, content)];
  for (const item of items) {
    if (item.decision.source === '11ty') {
      item.doc.body = eleventyBody(sources, /** @type {EleventyDoc} */ (item.eleventy), {
        placeImage: (doc, url) => placeImage(assets, doc, url),
        note: (text) => item.notes.push(text),
        fail: (text) => failures.push(text),
      });
    }
    for (const transform of TRANSFORMS) transform(item, context);
  }

  for (const item of items) for (const ref of uploadReferences(item.doc)) assets.ensure(ref);

  const writes = items.map((item) => ({
    path: item.path,
    text: serializeDocument(item.doc),
    swapped: item.decision.source !== 'importer',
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
  return { writes, rows, failures: [...failures, ...assets.failures], unmatched };
}

/** @returns {Item[]} */
function importedItems(sources, content) {
  const idByPath = new Map([...sources.pathById].map(([id, path]) => [path, id]));
  return [...content.files].flatMap(([path, text]) => {
    const wpId = idByPath.get(path);
    if (wpId === undefined) return [];
    const doc = parseDocument(text, path);
    return [{
      path,
      wpId,
      origin: 'import',
      doc,
      eleventy: eleventyCopy(sources, wpId, doc.front),
      decision: { source: 'importer' },
      notes: [],
    }];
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
