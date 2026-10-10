import { parseDocument } from './document.mjs';
import { rewriteLinks, textOutsideCode } from './rewrite.mjs';

/**
 * Every `/uploads/…` path a document points at: link and image destinations,
 * HTML src and href, and the `enclosure` and `image` front matter keys.
 */
export function uploadReferences({ front, body }) {
  const refs = [];
  rewriteLinks(body, (url) => {
    refs.push(url);
    return undefined;
  });
  const enclosure = front.enclosure;
  if (enclosure !== null && typeof enclosure === 'object' && typeof enclosure.url === 'string') refs.push(enclosure.url);
  if (typeof front.image === 'string') refs.push(front.image);
  return refs.filter((url) => url.startsWith('/uploads/')).map(uploadPath);
}

/** `/uploads/2024/05/a%20b.png#x` → `2024/05/a b.png` */
export function uploadPath(url) {
  return decodeURIComponent(url.replace(/[?#].*$/, '').slice('/uploads/'.length));
}

/**
 * @param {{ path: string, text: string, swapped: boolean }[]} final every content document as it will be
 * @param {Set<string>} uploads every file under content/uploads once copies are made
 * @returns {string[]} failures
 */
export function validate(final, uploads) {
  const failures = [];
  for (const { path, text, swapped } of final) {
    const doc = parseDocument(text, path);
    if (swapped) {
      if (doc.body.includes('class="token')) failures.push(`${path}: Prism token spans in the body`);
      if (/\{%|%\}/.test(textOutsideCode(doc.body))) failures.push(`${path}: leftover {% %} shortcode`);
    }
    for (const ref of uploadReferences(doc)) {
      if (!uploads.has(ref)) failures.push(`${path}: /uploads/${ref} is not in content/uploads`);
    }
  }
  return failures;
}
