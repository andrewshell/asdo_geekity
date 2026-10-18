#!/usr/bin/env node
// Phase 7's internal link check. Every href, src, srcset and poster in a post
// or page body, the front matter's photo, image and enclosure urls, and the
// site.json menus, where the link stays on this site (root-relative, relative,
// or absolute to andrewshell.org or blog.andrewshell.org), must answer 200 or
// one 301 to a 200 on --base. External links are out of scope.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { parseDocument } from '../overlay/document.mjs';
import { renderMarkdown } from '../overlay/text.mjs';
import { LOCAL, key, loadSite } from '../redirects/site.mjs';

const { values: args } = parseArgs({
  options: {
    base: { type: 'string', default: 'http://127.0.0.1:3018' },
    prod: { type: 'string', default: 'https://andrewshell.org' },
  },
});
const CONTENT = resolve(dirname(new URL(import.meta.url).pathname), '../../content');
const REPORT_FILE = join(LOCAL, 'reports/parity-links.tsv');
const SITE_ORIGIN = 'https://andrewshell.org';
const OWN_HOSTS = new Set(['andrewshell.org', 'blog.andrewshell.org']);
const HEADERS = { 'User-Agent': 'asdo-parity-check' };

const site = loadSite();
const isDraft = (path) => site.drafts.has(path);

/** @typedef {{ doc: string, draft: boolean, absolute: boolean }} Citation */
/** @typedef {{ status: number, location?: string, hop?: number }} Answer */
/** @typedef {{ target: string, raw: string, sources: Citation[], status?: number, hop?: number, final?: string, prod?: Answer }} Link */

/** @type {Map<string, Link>} */
const links = new Map();

function cite(href, base, citation) {
  const value = href.trim();
  if (value === '' || value.startsWith('#')) return;
  let url;
  try {
    url = new URL(value, base);
  } catch {
    return;
  }
  if (!/^https?:$/.test(url.protocol) || !OWN_HOSTS.has(url.hostname)) return;
  const raw = `${url.pathname}${url.search}`;
  const target = key(raw);
  const link = links.get(target) ?? { target, raw, sources: [] };
  link.sources.push({ ...citation, absolute: /^(?:https?:)?\/\//i.test(value) });
  links.set(target, link);
}

const ATTRIBUTE = /\s(href|src|srcset|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const decode = (text) => text.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function bodyHrefs(html) {
  const hrefs = [];
  for (const tag of html.matchAll(/<[a-z][^>]*>/gi)) {
    for (const [, name, ...values] of tag[0].matchAll(ATTRIBUTE)) {
      const value = decode(values.find((v) => v !== undefined));
      if (name.toLowerCase() === 'srcset') hrefs.push(...value.split(',').map((part) => part.trim().split(/\s+/)[0]));
      else hrefs.push(value);
    }
  }
  return hrefs;
}

function frontHrefs(front) {
  const photos = Array.isArray(front.photo) ? front.photo : front.photo ? [front.photo] : [];
  return [
    ...photos.map((p) => (typeof p === 'string' ? p : p?.url)),
    typeof front.image === 'string' ? front.image : front.image?.url,
    front.enclosure?.url,
  ].filter((v) => typeof v === 'string');
}

for (const dir of ['posts', 'pages']) {
  for (const name of readdirSync(join(CONTENT, dir)).filter((n) => n.endsWith('.md')).sort()) {
    const doc = `${dir}/${name}`;
    const { front, body } = parseDocument(readFileSync(join(CONTENT, dir, name), 'utf8'), doc);
    const base = new URL(front.permalink ?? '/', SITE_ORIGIN);
    const citation = { doc, draft: front.draft === true };
    for (const href of frontHrefs(front)) cite(href, base, { ...citation, doc: `${doc} (front matter)` });
    for (const href of bodyHrefs(renderMarkdown(body))) cite(href, base, citation);
  }
}
const { menus = {} } = JSON.parse(readFileSync(join(CONTENT, '_data/site.json'), 'utf8'));
for (const [menu, items] of Object.entries(menus)) {
  for (const item of items) cite(item.url, SITE_ORIGIN, { doc: `site.json menus.${menu}`, draft: false });
}

async function request(origin, path) {
  const response = await fetch(new URL(path, origin), { redirect: 'manual', headers: HEADERS });
  await response.arrayBuffer();
  const location = response.headers.get('location');
  if (location === null) return { status: response.status };
  const url = new URL(location, new URL(path, origin));
  return { status: response.status, location: `${url.pathname}${url.search}` };
}

async function probe(link) {
  const first = await request(args.base, link.raw);
  if (first.status < 300 || first.status >= 400 || first.location === undefined) return { status: first.status, final: link.target };
  const second = await request(args.base, first.location);
  return { status: first.status, hop: second.status, final: key(first.location) };
}

async function drain(items, concurrency, work) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
    }),
  );
}

const reached = (link) => link.status === 200 || (link.status === 301 && link.hop === 200);

// Prod serves the plugin's /uploads/ files at their WordPress path.
const prodPath = (raw) => raw.replace(/^\/uploads\//, '/wp-content/uploads/');

const deadOnDraft = (link) =>
  (link.status === 404 && isDraft(link.target)) || (link.status === 301 && link.hop === 404 && isDraft(link.final));
const publishedSources = (link) => link.sources.filter((s) => !s.draft).map((s) => s.doc);

/** Accepted outliers among the targets that don't answer 200 or one 301 to a 200. */
const CATEGORIES = [
  {
    id: 'draft-to-draft',
    why: 'a draft (D1, added-blogroll, the how-to-docker-caddy note) linking to another draft: 404 until published, and no reader can reach the link',
    match: (link) => deadOnDraft(link) && publishedSources(link).length === 0,
  },
  {
    id: 'broken-on-prod-too',
    why: 'WordPress answers the same path (or its /wp-content/uploads/ form) with an error today (directly or after one redirect): the link was already broken before the move',
    match: (link) => !deadOnDraft(link) && link.prod !== undefined && (link.prod.hop ?? link.prod.status) >= 400,
  },
];

const all = [...links.values()].sort((a, b) => (a.target < b.target ? -1 : 1));
await drain(all, 8, async (link) => Object.assign(link, await probe(link)));
await drain(
  all.filter((link) => !reached(link) && !deadOnDraft(link)),
  4,
  async (link) => {
    const first = await request(args.prod, prodPath(link.raw));
    link.prod = first.location === undefined ? first : { ...first, hop: (await request(args.prod, first.location)).status };
  },
);

function verdict(link) {
  if (reached(link)) return { outcome: 'ok', why: '' };
  if (deadOnDraft(link) && publishedSources(link).length > 0) {
    return { outcome: 'fail', why: `published-links-draft: ${publishedSources(link).join(', ')} link to a draft a reader gets a 404 for` };
  }
  const category = CATEGORIES.find((c) => c.match(link));
  if (category !== undefined) return { outcome: 'accepted', why: category.id };
  return { outcome: 'fail', why: link.status === 301 ? `chain or dead end: 301 -> ${link.final} (${link.hop})` : `status ${link.status}` };
}

const note = (link) => {
  const absolute = [...new Set(link.sources.filter((s) => s.absolute && !s.doc.startsWith('site.json')).map((s) => s.doc))];
  return absolute.length === 0 ? '' : `absolute link left in ${absolute.join(', ')}`;
};

const answer = (a) => (a === undefined ? '' : a.location === undefined ? String(a.status) : `${a.status} -> ${a.location} (${a.hop})`);
const sourceList = (link) => [...new Set(link.sources.map((s) => (s.draft ? `${s.doc} [draft]` : s.doc)))].join(', ');

const rows = all.map((link) => ({ link, note: note(link), ...verdict(link) }));
const tsv =
  [
    'target\tsources\tstatus\thop\tfinal\tprod\tnote\toutcome\twhy',
    ...rows.map(({ link, note, outcome, why }) =>
      [link.target, sourceList(link), link.status, link.hop ?? '', link.final, answer(link.prod), note, outcome, why].join('\t'),
    ),
  ].join('\n') + '\n';
mkdirSync(dirname(REPORT_FILE), { recursive: true });
writeFileSync(REPORT_FILE, tsv);

const count = (outcome) => rows.filter((r) => r.outcome === outcome).length;
console.log(
  `checked ${rows.length} internal targets from ${new Set(all.flatMap((l) => l.sources.map((s) => s.doc.replace(/ \(front matter\)$/, '')))).size} sources: ok ${count('ok')}, accepted ${count('accepted')}, fail ${count('fail')}`,
);
for (const category of CATEGORIES) {
  const hits = rows.filter((r) => r.why === category.id).length;
  if (hits > 0) console.log(`accepted ${category.id}: ${hits} (${category.why})`);
}
for (const { link, note, outcome, why } of rows) {
  if (outcome !== 'ok') console.log(`${outcome}\t${link.target}\t${link.status}${link.hop ? ` -> ${link.final} (${link.hop})` : ''}\tprod ${answer(link.prod) || '-'}\t${why}\t${sourceList(link)}`);
}
const notes = rows.filter((r) => r.note !== '');
console.log(`absolute andrewshell.org links left in bodies or front matter: ${notes.length}`);
for (const { link, note } of notes) console.log(`  ${link.target}: ${note}`);
process.exit(count('fail') > 0 ? 1 : 0);
