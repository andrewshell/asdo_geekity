// The inputs phase 4 reads, and a model of which paths Geekity answers itself.
// Shared by generate.mjs and check.mjs so both agree on what "live" means.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { parseDocument } from '../overlay/document.mjs';

const here = dirname(new URL(import.meta.url).pathname);
const ROOT = resolve(here, '../..');
export const LOCAL = join(ROOT, '_local');
const CONTENT = join(ROOT, 'content');
const ELEVENTY = resolve(process.env.HOME ?? '', 'code/personal/blog-asdo-11ty');
export const LEGACY_FILE = join(CONTENT, '_data/redirects/legacy.json');

const HOSTS = /^https?:\/\/(?:blog\.)?andrewshell\.org(?=\/|$)/;

/**
 * A URL or path as Geekity keys it: the percent-decoded path, plus the query
 * with its parameters sorted when there is one. Decoding is what makes
 * `%e2%99%a5` and `%E2%99%A5` one path (TASK-314).
 */
export function key(url) {
  const local = url.replace(HOSTS, '') || '/';
  const parsed = new URL(local, 'http://site.invalid');
  let path = parsed.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {}
  parsed.searchParams.sort();
  const query = parsed.searchParams.toString();
  return query === '' ? path : `${path}?${query}`;
}

export const hasQuery = (k) => k.includes('?');

/** `redir <from> <to> 301` lines of the blog.andrewshell.org Caddy block, minus its catch-all. */
export function loadCaddy() {
  const text = readFileSync(join(LOCAL, 'snapshot/baseline/blog-redirects.caddy'), 'utf8');
  return text
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([word, from]) => word === 'redir' && from !== '*')
    .map(([, from, to]) => ({ raw: from, from: key(from), to: key(to) }));
}

/** The 11ty site's Netlify `_redirects`: `<from> <to> 301`. */
export function loadNetlify() {
  const text = readFileSync(join(ELEVENTY, 'public/_redirects'), 'utf8');
  return text
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([from]) => from?.startsWith('/'))
    .map(([from, to]) => ({ raw: from, from: key(from), to: key(to) }));
}

/** What andrewshell.org answered for each path on capture day. */
export function loadBaseline() {
  const [, ...rows] = readFileSync(join(LOCAL, 'snapshot/baseline/urls.tsv'), 'utf8').trim().split('\n');
  return rows.map((row) => {
    const [url, status, location, , sources] = row.split('\t');
    const raw = url.replace(HOSTS, '') || '/';
    return {
      raw,
      from: key(url),
      status: Number(status),
      location: location ? key(location) : undefined,
      sources: sources.split(','),
    };
  });
}

export function loadWordpressRedirects() {
  const map = JSON.parse(readFileSync(join(CONTENT, '_data/redirects/wordpress.json'), 'utf8'));
  return new Map(Object.entries(map).map(([from, to]) => [key(from), key(to)]));
}

/** D1: the 11ty essays that never reached WordPress, by target permalink. */
export function loadD1() {
  return new Set(
    readFileSync(join(LOCAL, 'notes/essays-missing-from-wordpress.tsv'), 'utf8')
      .trim()
      .split('\n')
      .map((row) => key(row.split('\t')[1])),
  );
}

function loadDocuments() {
  return ['posts', 'pages'].flatMap((dir) =>
    readdirSync(join(CONTENT, dir))
      .filter((name) => name.endsWith('.md'))
      .map((name) => {
        const { front } = parseDocument(readFileSync(join(CONTENT, dir, name), 'utf8'), name);
        return { file: `${dir}/${name}`, slug: name.replace(/\.md$/, ''), front };
      }),
  );
}

// Geekity's fixed public routes (packages/cms/src/web/routes.ts and the
// federation mount). Prefixes end in `/`; everything under them is a route.
const CORE_PATHS = [
  '/feed/', '/feed/atom/', '/feed/json/', '/feed/rss/', '/comments/feed/',
  '/sitemap.xml', '/robots.txt', '/search/', '/search', '/manifest.webmanifest',
  '/favicon.ico', '/opensearch.xml', '/llms.txt', '/healthz', '/nodeinfo/2.1', '/inbox/',
];
const CORE_PREFIXES = ['/theme/', '/comment/', '/replies/', '/_geekity/', '/admin', '/.well-known/'];
const CORE_PATTERNS = [/^\/sitemap-\d+\.xml$/];
// Served by the plugin-wordpress route while the plugin is enabled.
const PLUGIN_PREFIXES = ['/wp-content/uploads/'];
// Caddy answers these before Geekity sees them (D7).
const CADDY_PATHS = ['/rss.xml'];

const FEED_SPELLINGS = ['feed/', 'feed/atom/', 'feed/json/', 'feed/rss/'];

/**
 * Which paths Geekity answers without a declared redirect, and why, plus the
 * draft permalinks (404 until published) and every `redirect_from`.
 */
export function loadSite() {
  const site = JSON.parse(readFileSync(join(CONTENT, '_data/site.json'), 'utf8'));
  const documents = loadDocuments();
  const live = new Map();
  const drafts = new Map();
  const moved = new Map();
  const tagBase = site.tagBase ?? 'tag';
  const categoryBase = site.categoryBase ?? 'category';
  const archives = new Set(['/author/andrew/']);

  for (const { file, slug, front } of documents) {
    const permalink = key(front.permalink);
    if (front.draft === true) {
      drafts.set(permalink, file);
      continue;
    }
    live.set(permalink, slug === site.homepage ? `homepage alias (${file})` : `document ${file}`);
    for (const from of front.redirect_from ?? []) moved.set(key(from), permalink);
    for (const tag of front.tags ?? []) archives.add(`/${tagBase}/${tag.toLowerCase()}/`);
    for (const category of front.categories ?? []) archives.add(`/${categoryBase}/${category}/`);
  }
  for (const root of archives) {
    live.set(root, 'taxonomy archive');
    for (const feed of FEED_SPELLINGS) live.set(`${root}${feed}`, 'taxonomy feed');
  }
  live.set('/', 'front page');
  for (const path of CORE_PATHS) live.set(path, 'core route');
  for (const path of CADDY_PATHS) live.set(path, 'Caddy rss-proxy (D7)');

  const liveReason = (path) =>
    live.get(path) ??
    (path.startsWith('/uploads/') ? (existsSync(join(CONTENT, decodeURIComponent(path))) ? 'upload' : undefined) : undefined) ??
    (CORE_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
    CORE_PATTERNS.some((pattern) => pattern.test(path))
      ? 'core route'
      : PLUGIN_PREFIXES.some((prefix) => path.startsWith(prefix))
        ? 'plugin-wordpress route'
        : undefined);

  return { liveReason, drafts, moved };
}

/** Every file under `dir`, as paths relative to it. */
function filesUnder(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true })
    .map(String)
    .filter((file) => !file.split('/').pop().startsWith('.') && statSync(join(dir, file)).isFile());
}

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/**
 * The 11ty site's own images and uploads, at the URLs 11ty served them, with
 * the upload holding the same bytes now. `orphans` are the ones with no copy
 * here: nothing links to them, and they 404 on prod today.
 */
export function loadLegacyAssets() {
  const uploads = join(CONTENT, 'uploads');
  const byHash = new Map();
  for (const file of filesUnder(uploads).sort()) {
    const hash = sha256(join(uploads, file));
    if (!byHash.has(hash)) byHash.set(hash, `/uploads/${file}`);
  }
  const served = [
    ['/essays/img/', join(ELEVENTY, 'content/essays/img')],
    ['/notes/img/', join(ELEVENTY, 'content/notes/img')],
    ['/uploads/', join(ELEVENTY, 'public/uploads')],
  ];
  const assets = [];
  const orphans = [];
  for (const [prefix, dir] of served) {
    for (const file of filesUnder(dir)) {
      const from = `${prefix}${file}`;
      if (prefix === '/uploads/' && existsSync(join(uploads, file))) continue;
      const to = byHash.get(sha256(join(dir, file)));
      if (to === undefined) orphans.push(from);
      else assets.push({ from, to });
    }
  }
  return { assets, orphans: orphans.sort() };
}
