import { dump, load } from 'js-yaml';

// Geekity's KNOWN_FRONT_MATTER_KEYS (packages/cms/src/content/document.ts), in its order.
const KNOWN_KEYS = [
  'title',
  'date',
  'updated',
  'permalink',
  'redirect_from',
  'tags',
  'categories',
  'draft',
  'description',
  'author',
  'in-reply-to',
  'activitypub',
];

/** @typedef {{ front: Record<string, unknown>, body: string }} Doc */

/** @returns {Doc} */
export function parseDocument(text, path) {
  if (!text.startsWith('---\n')) throw new Error(`${path} has no front matter`);
  const end = text.indexOf('\n---\n', 3);
  if (end === -1) throw new Error(`${path} has unterminated front matter`);
  const front = load(text.slice(4, end + 1)) ?? {};
  const body = text.slice(end + 5).replace(/\r\n?/g, '\n').trim();
  return { front, body };
}

/** Writes a document the way Geekity's serializeDocument and the importer do. */
export function serializeDocument({ front, body }) {
  const ordered = {};
  for (const key of KNOWN_KEYS) if (key in front) ordered[key] = front[key];
  for (const [key, value] of Object.entries(front)) if (!(key in ordered)) ordered[key] = value;
  for (const [key, value] of Object.entries(ordered)) {
    if (value === undefined || (Array.isArray(value) && value.length === 0)) delete ordered[key];
  }
  const yaml = dump(ordered, { lineWidth: -1, noRefs: true });
  const text = body.trim();
  return text === '' ? `---\n${yaml}---\n` : `---\n${yaml}---\n\n${text}\n`;
}

/** Same form as the importer's JSON files. */
export function serializeJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}
