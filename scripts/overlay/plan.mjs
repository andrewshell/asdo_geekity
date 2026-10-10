import { parseDocument, serializeDocument } from './document.mjs';
import { relativizeSiteLinks } from './rewrite.mjs';

/**
 * @typedef {import('./document.mjs').Doc} Doc
 * @typedef {import('./sources.mjs').Sources} Sources
 * @typedef {{ source: 'importer' }} ImporterBody
 * @typedef {ImporterBody} BodyDecision
 * @typedef {{
 *   path: string,
 *   wpId: number | undefined,
 *   origin: 'import',
 *   doc: Doc,
 *   decision: BodyDecision,
 *   notes: string[],
 * }} Item
 * @typedef {{ path: string, text: string }} Write
 * @typedef {{ writes: Write[], rows: string[][] }} Plan
 */

const CONTACT_PAGE = 'pages/contact.md';
const SEARCH_PAGE_ID = 183;

/** Applied to every item, in this order. Each one edits `item.doc` in place. */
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
  function rootRelativeLinks(item) {
    item.doc.body = relativizeSiteLinks(item.doc.body);
  },
];

/**
 * @param {Sources} sources
 * @param {{ files: Map<string, string> }} content
 * @returns {Plan}
 */
export function buildPlan(sources, content) {
  /** @type {Item[]} */
  const items = [];
  const idByPath = new Map([...sources.pathById].map(([id, path]) => [path, id]));
  for (const [path, text] of content.files) {
    items.push({
      path,
      wpId: idByPath.get(path),
      origin: 'import',
      doc: parseDocument(text, path),
      decision: { source: 'importer' },
      notes: [],
    });
  }

  for (const item of items) for (const transform of TRANSFORMS) transform(item);

  const writes = items.map((item) => ({ path: item.path, text: serializeDocument(item.doc) }));
  const rows = items
    .map((item) => [item.path, String(item.wpId ?? ''), item.origin, item.decision.source, '', item.notes.join('; ')])
    .sort((a, b) => a[0].localeCompare(b[0]));
  return { writes, rows };
}
