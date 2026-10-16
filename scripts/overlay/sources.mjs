import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { parseDocument } from './document.mjs';

/**
 * @typedef {{ id: number, type: string, status: string, slug: string, guid: string,
 *   link: string, html: string }} WxrItem
 * @typedef {{ type: string, status: string, markdown: string }} FilteredItem
 * @typedef {{ root: string, kind: 'essays' | 'notes', file: string, slug: string,
 *   front: Record<string, unknown>, body: string }} EleventyDoc
 * @typedef {{ file: string, slug: string, target: string }} D1Row
 * @typedef {{
 *   wxr: Map<number, WxrItem>,
 *   filtered: Map<number, FilteredItem>,
 *   pathById: Map<number, string>,
 *   eleventy: Map<string, EleventyDoc>,
 *   caddy: Map<string, string>,
 *   d1: D1Row[],
 *   overrides: Record<string, '11ty' | 'wordpress'>,
 * }} Sources
 */

/** @returns {Sources} */
export function loadSources({ local, eleventy, overrides }) {
  return {
    wxr: loadWxr(join(local, 'andrewshell039sweblog.WordPress.2026-10-08.xml')),
    filtered: loadFiltered(join(local, 'snapshot/markdown.json')),
    pathById: loadImportReport(join(local, 'reports/import.tsv')),
    eleventy: loadEleventy(eleventy),
    caddy: loadCaddy(join(local, 'snapshot/baseline/blog-redirects.caddy')),
    d1: loadD1(join(local, 'notes/essays-missing-from-wordpress.tsv')),
    overrides: JSON.parse(readFileSync(overrides, 'utf8')),
  };
}

function loadWxr(path) {
  const xml = readFileSync(path, 'utf8');
  const items = new Map();
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const field = (name) => {
      const match = item.match(new RegExp(`<${name}(?: [^>]*)?>([\\s\\S]*?)</${name}>`));
      return match === null ? '' : xmlText(match[1]);
    };
    const id = Number(field('wp:post_id'));
    items.set(id, {
      id,
      type: field('wp:post_type'),
      status: field('wp:status'),
      slug: field('wp:post_name'),
      guid: field('guid'),
      link: field('link'),
      html: field('content:encoded'),
    });
  }
  return items;
}

export function xmlText(raw) {
  const cdata = raw.match(/^<!\[CDATA\[([\s\S]*)\]\]>$/);
  if (cdata !== null) return cdata[1].replaceAll(']]]]><![CDATA[>', ']]>');
  return raw.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity) => {
    if (entity[0] === '#') {
      return String.fromCodePoint(entity[1] === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1)));
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity.toLowerCase()];
  });
}

function loadFiltered(path) {
  const { items } = JSON.parse(readFileSync(path, 'utf8'));
  return new Map(Object.entries(items).map(([id, item]) => [Number(id), item]));
}

function loadImportReport(path) {
  const pathById = new Map();
  const lines = readFileSync(path, 'utf8').split('\n');
  const header = lines.findIndex((line) => line.startsWith('outcome\t'));
  for (const line of lines.slice(header + 1)) {
    const [, type, id, , file] = line.split('\t');
    if ((type === 'post' || type === 'page') && file?.endsWith('.md')) pathById.set(Number(id), file);
  }
  return pathById;
}

function loadEleventy(root) {
  const docs = new Map();
  for (const kind of /** @type {const} */ (['essays', 'notes'])) {
    const dir = join(root, 'content', kind);
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.md')).sort()) {
      const { front, body } = parseDocument(readFileSync(join(dir, file), 'utf8'), join(dir, file));
      const slug = file.replace(/\.md$/, '').replace(/^\d{8}-/, '');
      docs.set(`${kind}/${slug}`, { root, kind, file, slug, front, body });
    }
  }
  return docs;
}

function loadCaddy(path) {
  const map = new Map();
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const match = line.match(/^redir (\/\S*) https:\/\/andrewshell\.org(\/\S*) 301$/);
    if (match !== null) map.set(match[1], match[2]);
  }
  return map;
}

function loadD1(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [file, url] = line.split('\t');
      return {
        file,
        slug: file.replace(/\.md$/, '').replace(/^\d{8}-/, ''),
        target: new URL(url).pathname,
      };
    });
}

/** The site's content files, read once: content-relative path → text. */
export function loadContent(contentDir) {
  const files = new Map();
  for (const dir of ['posts', 'pages']) {
    for (const name of readdirSync(join(contentDir, dir)).sort()) {
      if (name.endsWith('.md')) files.set(`${dir}/${name}`, readFileSync(join(contentDir, dir, name), 'utf8'));
    }
  }
  const mediaPath = join(contentDir, '_data/media.json');
  const media = existsSync(mediaPath) ? JSON.parse(readFileSync(mediaPath, 'utf8')) : {};
  return { files, media };
}
