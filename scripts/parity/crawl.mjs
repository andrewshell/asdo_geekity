#!/usr/bin/env node
// Phase 7's crawl diff. For every baseline URL prod answered 200 with HTML,
// fetch the path from prod (live) and from the base, and compare what a reader
// sees: the title, the publish instant and the body text of an entry, or the
// posts a listing links to. Status and redirect parity are check.mjs's job;
// here the base only has to land on a 200, directly or by one 301.
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { parseDocument } from '../overlay/document.mjs';
import { xmlText } from '../overlay/sources.mjs';
import { decodeEntities, htmlText, wordDiff } from '../overlay/text.mjs';
import { LEGACY_FILE, LOCAL, key, loadWordpressRedirects } from '../redirects/site.mjs';

const { diffArrays } = createRequire(new URL('../overlay/package.json', import.meta.url))('diff');

const { values: args } = parseArgs({
  options: {
    base: { type: 'string', default: 'http://127.0.0.1:3018' },
    prod: { type: 'string', default: 'https://andrewshell.org' },
  },
});
const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '../..');
const CONTENT = join(ROOT, 'content');
const REPORT_FILE = join(LOCAL, 'reports/parity-crawl.tsv');
const WXR_FILE = join(LOCAL, 'wordpress.xml');
const HOSTS = /^https?:\/\/(?:blog\.)?andrewshell\.org(?=\/|$)/;

/**
 * @typedef {{ prose: string, code: string[] }} Body
 * @typedef {{ status: number, hop?: string, canonical?: string | null, title?: string | null,
 *   published?: string | null, publishedText?: string | null, updated?: string | null,
 *   inReplyTo?: string | null, body?: Body, contactForm?: boolean,
 *   entries?: string[], paginated?: boolean }} Side
 *   `status` 0 is a network error; `hop` is where the base's one 301 led.
 * @typedef {{ field: 'status' | 'title' | 'published' | 'canonical' | 'inReplyTo' | 'prose' | 'code' | 'entries',
 *   detail: string, changed?: string[] }} Diff
 * @typedef {'entry' | 'front' | 'archive' | 'listing' | 'search'} Kind
 * @typedef {{ path: string, raw: string, kind: Kind, prod: Side, base: Side, diffs: Diff[],
 *   doc?: Doc, wxr?: WxrItem }} CrawlRecord
 * @typedef {{ file: string, date?: string, bodySource?: string, canonical?: string }} Doc
 * @typedef {{ id: number, format: string, modified: string, date: string, dateGmt: string }} WxrItem
 * `modified` is post_modified, WordPress's local wall clock.
 */

/** Content documents by permalink, with the overlay's record of which body each took (D2). */
function loadDocs() {
  const bodySource = new Map(
    readFileSync(join(LOCAL, 'reports/overlay.tsv'), 'utf8')
      .trim()
      .split('\n')
      .slice(1)
      .map((line) => line.split('\t'))
      .map(([file, , , source]) => [file, source]),
  );
  const docs = new Map();
  for (const dir of ['posts', 'pages']) {
    for (const name of readdirSync(join(CONTENT, dir)).filter((n) => n.endsWith('.md'))) {
      const file = `${dir}/${name}`;
      const { front } = parseDocument(readFileSync(join(CONTENT, file), 'utf8'), file);
      if (front.draft === true) continue;
      docs.set(key(front.permalink), {
        file,
        date: front.date,
        bodySource: bodySource.get(file),
        canonical: front.canonical_href,
      });
    }
  }
  return docs;
}

/** The export's posts and pages by path, with the modified instant the local site was built from. */
function loadWxr() {
  const items = new Map();
  for (const [, item] of readFileSync(WXR_FILE, 'utf8').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const field = (name) => xmlText(item.match(new RegExp(`<${name}(?: [^>]*)?>([\\s\\S]*?)</${name}>`))?.[1] ?? '');
    if (field('wp:status') !== 'publish') continue;
    items.set(key(field('link')), {
      id: Number(field('wp:post_id')),
      format: item.match(/domain="post_format"[^>]*><!\[CDATA\[(.*?)\]\]>/)?.[1] ?? '',
      modified: field('wp:post_modified').replace(' ', 'T'),
      date: field('wp:post_date'),
      dateGmt: field('wp:post_date_gmt'),
    });
  }
  return items;
}

function loadTargets() {
  const [, ...rows] = readFileSync(join(LOCAL, 'snapshot/baseline/urls.tsv'), 'utf8').trim().split('\n');
  return rows
    .map((row) => row.split('\t'))
    .filter(([, status, , type]) => status === '200' && type.startsWith('text/html'))
    .map(([url]) => url.replace(HOSTS, '') || '/');
}

const docs = loadDocs();
const wxr = loadWxr();
// Prod's bodies still link old /essays/slug/ URLs; the base's were rewritten to
// the permalink they redirect to, so a listing resolves both before comparing.
const redirects = new Map([
  ...loadWordpressRedirects(),
  ...Object.entries(JSON.parse(readFileSync(LEGACY_FILE, 'utf8'))).map(([from, to]) => [key(from), key(to)]),
]);
const postPaths = new Set([...docs].filter(([, d]) => d.file.startsWith('posts/')).map(([p]) => p));

/** @returns {Kind} */
function kindOf(path) {
  if (path === '/') return 'front';
  if (path === '/essays/') return 'archive';
  if (/^\/(tag|category|author)\//.test(path)) return 'listing';
  if (path.includes('?')) return 'search';
  return 'entry';
}

/** The element whose opening tag starts at `start`, through its matching close tag. */
function element(html, start) {
  const name = html.slice(start + 1).match(/^\w+/)[0];
  const tags = new RegExp(`<(/?)${name}\\b[^>]*>`, 'gi');
  tags.lastIndex = start;
  let depth = 0;
  for (const match of html.matchAll(tags)) {
    depth += match[1] === '' ? 1 : -1;
    if (depth === 0) return html.slice(start, match.index + match[0].length);
  }
  return html.slice(start);
}

const firstElement = (html, opening) => {
  const at = html.search(opening);
  return at === -1 ? undefined : element(html, at);
};
const text = (html) => decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const instant = (value) => (value === undefined ? null : new Date(value).toISOString());
const attr = (html, pattern) => html.match(pattern)?.[1];

// wptexturize and convert_smilies rewrite text on prod only: dashes, quotes,
// `1920x1080` and `:-)`.
const fold = (s) =>
  s
    .replace(/[‘’′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[‐‑‒–—―−]+|-{2,}/g, '-')
    .replace(/×/g, 'x')
    .replace(/:-?\)/g, '🙂');

// htmlText is D2's normaliser. Geekity captions a video embed with its source
// link, which htmlText's token for the iframe already stands for.
function normalise(html) {
  const { prose, code } = htmlText(
    html.replace(/(<figure class="video-embed\b[^>]*>[\s\S]*?)<figcaption>[\s\S]*?<\/figcaption>/g, '$1'),
  );
  return { prose: fold(prose), code };
}

/**
 * The post an entry replies to, and its body without the reply's display:
 * prod's ActivityPub plugin puts a reply block in the body, which the importer
 * turns into `in-reply-to`, drawn by Geekity as a citation outside e-content.
 */
function replyOf(article, content) {
  const block = content.search(/<div\b[^>]*class="[^"]*\bwp-block-activitypub-reply\b/);
  if (block !== -1) {
    const reply = element(content, block);
    return { inReplyTo: attr(reply, /data-in-reply-to="([^"]*)"/), content: content.replace(reply, '') };
  }
  const cite = firstElement(article, /<div\b[^>]*class="[^"]*\bu-in-reply-to\b/);
  return { inReplyTo: cite === undefined ? null : attr(cite, /href="([^"]*)"/), content };
}

/** @returns {Omit<Side, 'status' | 'hop'>} */
function extract(html, kind) {
  const main = firstElement(html, /<main\b/i) ?? html;
  const canonical = attr(html, /<link rel="canonical" href="([^"]*)"/);
  const side = { canonical: canonical === undefined ? null : key(decodeEntities(canonical)) };
  if (kind !== 'entry') {
    const entries = new Set();
    for (const [, href] of main.matchAll(/<a\b[^>]*?\shref="([^"]*)"/gi)) {
      const link = key(decodeEntities(href));
      const path = redirects.get(link) ?? link;
      if (postPaths.has(path)) entries.add(path);
    }
    const paginated = /<a\b[^>]*href="[^"]*\/page\/2\/"/.test(main);
    return { ...side, entries: [...entries], paginated };
  }
  const article = firstElement(main, /<article\b[^>]*class="[^"]*\bh-entry\b/i) ?? main;
  const heading = firstElement(article, /<h1\b[^>]*class="[^"]*\bp-name\b/i);
  let content = firstElement(article, /<(section|div)\b[^>]*class="[^"]*\be-content\b/i) ?? '';
  // Both themes close e-content with a paragraph holding the permalink and
  // dates; a cited post's own dt-published sits outside it.
  const at = content.search(/<time\b[^>]*\bdt-published\b/);
  const meta = at === -1 ? '' : content.slice(content.lastIndexOf('<p', at));
  if (at !== -1) content = content.slice(0, content.lastIndexOf('<p', at));
  const reply = replyOf(article, content);
  return {
    ...side,
    title: heading === undefined ? null : fold(text(heading)),
    published: instant(attr(meta, /<time\b[^>]*\bdt-published\b[^>]*datetime="([^"]*)"/)),
    publishedText: attr(meta, /<time\b[^>]*\bdt-published\b[^>]*>([^<]*)</)?.trim() ?? null,
    updated: attr(meta, /<time\b[^>]*\bdt-updated\b[^>]*datetime="([^"]*)"/) ?? null,
    inReplyTo: reply.inReplyTo ?? null,
    body: normalise(reply.content),
    contactForm: /<form\b[^>]*action="\/_geekity\/contact"/.test(html),
  };
}

const HEADERS = { 'User-Agent': 'asdo-parity-check' };

async function get(origin, path) {
  let response;
  try {
    response = await fetch(new URL(path, origin), { redirect: 'manual', headers: HEADERS });
  } catch {
    return { status: 0, html: '' };
  }
  const body = await response.text();
  const location = response.headers.get('location');
  // Only the path of a redirect is followed, so an absolute andrewshell.org
  // Location from the base never leaves the origin under test.
  const next = location === null ? undefined : (() => {
    const url = new URL(location, new URL(path, origin));
    return `${url.pathname}${url.search}`;
  })();
  return { status: response.status, html: body, next };
}

/** @returns {Promise<Side>} */
async function fetchSide(origin, path, kind, follow) {
  const first = await get(origin, path);
  if (first.status === 200) return { status: 200, ...extract(first.html, kind) };
  if (!follow || first.status !== 301 || first.next === undefined) return { status: first.status };
  const second = await get(origin, first.next);
  const hop = key(first.next);
  if (second.status !== 200) return { status: second.status, hop };
  return { status: 200, hop, ...extract(second.html, kind) };
}

/** Shared words over all words: 1 for identical text, 0 for nothing in common. */
function similarity(a, b) {
  const left = a.split(' ').filter(Boolean);
  const right = b.split(' ').filter(Boolean);
  if (left.length + right.length === 0) return 1;
  const common = diffArrays(left, right)
    .filter((part) => !part.added && !part.removed)
    .reduce((sum, part) => sum + part.value.length, 0);
  return (2 * common) / (left.length + right.length);
}

/**
 * WordPress prints dt-published from post_date in the site's timezone, and its
 * feeds and AP objects from post_date_gmt. The 11ty import into WordPress wrote
 * the same clock time to both, so for those posts prod's page is 5 or 6 hours
 * later than prod's own feed; the base prints post_date_gmt.
 */
const dateSkew = ({ wxr: item, base }) =>
  item !== undefined && item.date === item.dateGmt && base.published === instant(`${item.dateGmt.replace(' ', 'T')}Z`);

const truncate = (s) => (s.length > 300 ? `${s.slice(0, 300)}…` : s);

/** @param {CrawlRecord} record @returns {Diff[]} */
function compare(record) {
  const { kind, prod, base } = record;
  const diffs = [];
  if (prod.status !== 200) return [{ field: 'status', detail: `prod answers ${prod.status} today` }];
  if (base.status !== 200) {
    const hop = base.hop === undefined ? '' : ` after 301 to ${base.hop}`;
    return [{ field: 'status', detail: `base answers ${base.status}${hop}` }];
  }
  // WordPress prints no canonical on archives; Geekity's own there is not compared.
  if (prod.canonical !== null && prod.canonical !== base.canonical) diffs.push({ field: 'canonical', detail: `${prod.canonical} vs ${base.canonical}` });
  if (kind !== 'entry') {
    const listed = prod.paginated ? base.entries.slice(0, prod.entries.length) : base.entries;
    const missing = prod.entries.filter((p) => !listed.includes(p));
    const extra = listed.filter((p) => !prod.entries.includes(p));
    const order = missing.length === 0 && extra.length === 0 && listed.some((p, i) => p !== prod.entries[i]);
    if (missing.length + extra.length > 0 || order) {
      diffs.push({
        field: 'entries',
        changed: [...missing, ...extra],
        detail: `prod ${prod.entries.length}${prod.paginated ? ' (page 1)' : ''}, base ${base.entries.length}` +
          (missing.length ? `; only prod: ${missing.join(' ')}` : '') +
          (extra.length ? `; only base: ${extra.join(' ')}` : '') +
          (order ? '; same set, different order' : ''),
      });
    }
    return diffs;
  }
  if (prod.inReplyTo !== base.inReplyTo) diffs.push({ field: 'inReplyTo', detail: `${prod.inReplyTo} vs ${base.inReplyTo}` });
  if (prod.title !== base.title) diffs.push({ field: 'title', detail: `${JSON.stringify(prod.title)} vs ${JSON.stringify(base.title)}` });
  if (prod.published !== base.published) {
    const shown = prod.publishedText === base.publishedText ? 'same day shown' : `shown "${prod.publishedText}" vs "${base.publishedText}"`;
    diffs.push({ field: 'published', detail: `${prod.published} vs ${base.published} (${shown}${dateSkew(record) ? '; WXR post_date = post_date_gmt' : ''})` });
  }
  // No similarity threshold: a ratio near 1 can still be one changed word, a
  // number or a negation, so every prose delta needs a category. The ratio is
  // reported to size the delta, not to accept it.
  if (prod.body.prose !== base.body.prose) {
    const ratio = similarity(prod.body.prose, base.body.prose);
    diffs.push({
      field: 'prose',
      detail: `similarity ${ratio.toFixed(3)}: ${truncate(wordDiff(prod.body.prose, base.body.prose, 5).replace(/\n…\n/g, ' … '))}`,
    });
  }
  if (prod.body.code.join('\n') !== base.body.code.join('\n')) {
    diffs.push({ field: 'code', detail: `prod ${prod.body.code.length} blocks, base ${base.body.code.length}` });
  }
  return diffs;
}

const PHOTO_POST = '/2026/08/meet-me-at-wordcamp/';
// Compared as WordPress's local wall clock, prod's dt-updated without its
// offset against post_modified: post_modified_gmt is skewed (see dateSkew).
const editedAfterExport = ({ prod, wxr: item }) =>
  item !== undefined && typeof prod.updated === 'string' && prod.updated.slice(0, 19) > item.modified;

/**
 * Differences that are expected, each with the reason it is accepted. A
 * category accepts one diff; a record is accepted when every diff has one.
 * @type {{ id: string, why: string, match: (record: CrawlRecord, diff: Diff) => boolean }[]}
 */
const CATEGORIES = [
  {
    id: 'status-untitled',
    why: 'D4: status-format posts import untitled and Geekity shows them as notes; prod prints the WordPress title',
    match: ({ wxr: item, base }, { field }) => field === 'title' && item?.format === 'Status' && base.title === null,
  },
  {
    id: 'photo-post-813',
    why: 'Photo post 813: the image and its caption paragraph moved to `photo` front matter (PHOTO_POSTS in plan.mjs), so the caption "Andrew at WordCamp US" is the only text prod\'s body has and the base\'s lacks; Andrew\'s edit on prod after the export (2026-10-09 02:05 UTC) changed no other body text',
    match: ({ path, prod, base }, { field }) =>
      path === PHOTO_POST &&
      field === 'prose' &&
      prod.body.prose === `${base.body.prose} Andrew at WordCamp US`,
  },
  {
    id: 'd2-mangled-code',
    why: 'D2: prod\'s code block is 11ty\'s rendered Prism output pasted into WordPress (`class="token` spans as text); the 11ty markdown\'s code replaced it, so the prose matches and the code is the clean original',
    match: ({ doc, prod }, { field }) => field === 'code' && doc?.bodySource === '11ty' && prod.body.code.some((block) => block.includes('class="token')),
  },
  {
    id: 'edited-after-export',
    why: 'Andrew edited the post on WordPress after the 2026-10-08 export (prod\'s dt-updated is later than the WXR\'s post_modified); the local body is the export\'s, and phase 8\'s fresh export brings the edit',
    match: (record, { field }) => ['prose', 'code', 'title'].includes(field) && editedAfterExport(record),
  },
  {
    id: 'listing-edited-after-export',
    why: 'a listing differs only by posts Andrew edited on WordPress after the 2026-10-08 export (813 moved from WPUS to WCUS on 2026-10-09); phase 8\'s fresh export brings the change',
    match: (_record, { field, changed }) =>
      field === 'entries' &&
      changed.length > 0 &&
      changed.every((path) => records.some((r) => r.path === path && editedAfterExport(r))),
  },
  {
    id: 'contact-form',
    why: 'The contact page: prod\'s body holds the Jetpack form, Geekity renders its own form outside the body from `contact: true` (TASK-418, plugin-wordpress 0.6.0)',
    match: ({ path, base }, { field }) => path === '/contact/' && field === 'prose' && base.contactForm === true,
  },
  {
    id: 'front-page-override',
    why: 'The front page is the `andrewshell` site theme\'s override (themes/andrewshell/layouts/front-page.njk), reviewed and decided equal to prod (phase 6, signed off 2026-10-18)',
    match: ({ kind }) => kind === 'front',
  },
  {
    id: 'own-substack-canonical',
    why: 'The 16 essays whose canonical was Andrew\'s own Substack dropped it (Andrew, 2026-10-18; OWN_SUBSTACK in eleventy.mjs); prod never printed it, so no body or canonical change is expected',
    match: (_, { field, detail }) => field === 'canonical' && detail.includes('andrewshell.substack.com'),
  },
  {
    id: 'guest-post-canonical',
    why: 'The Smarter Engineers guest post keeps its canonical to the original (Andrew, 2026-10-18); WordPress printed its own URL',
    match: ({ doc, base }, { field }) => field === 'canonical' && doc?.canonical !== undefined && base.canonical === key(doc.canonical),
  },
  {
    id: 'page-undated',
    why: 'A Geekity page has no date: the importer writes none to pages/*.md and the default theme prints none (D3; pages passed the phase 6 visual review, signed off 2026-10-18); WordPress printed the page\'s post_date',
    match: ({ doc, base }, { field }) =>
      field === 'published' && doc?.file.startsWith('pages/') === true && doc.date === undefined && base.published === null,
  },
  {
    id: 'jetpack-inline-code',
    why: 'D2 kept the Jetpack Markdown source, and prod\'s Jetpack render left some inline `code` spans as literal backticks; Geekity renders them as code, and the text is otherwise identical',
    match: ({ doc, prod, base }, { field }) =>
      field === 'prose' && ['wordpress', 'filtered'].includes(doc?.bodySource) && prod.body.prose.replaceAll('`', '') === base.body.prose,
  },
  {
    id: 'search-query',
    why: 'search links keep working as pages but ?keywords= and ?s= are not translated (accepted 2026-10-09, as in redirects/check.mjs)',
    match: ({ kind }) => kind === 'search',
  },
  {
    id: 'wordpress-local-date-skew',
    why: "WordPress stored the same value as post_date and post_date_gmt for these 11ty-era posts and printed it on the page as Chicago wall-clock; the base prints the UTC instant that prod's feeds, ActivityPub and the 11ty original carry (Andrew, 2026-10-18)",
    match: (record, { field }) => field === 'published' && dateSkew(record),
  },
  {
    id: 'title-repeats-opening',
    why: "Geekity's post type discovery shows no title when the title only repeats the body's opening words, so the post is a note (/2012/03/rt-proxy/; Andrew accepted it as a note, 2026-10-18)",
    match: ({ wxr: item, prod, base }, { field }) =>
      field === 'title' &&
      item?.format !== 'Status' &&
      base.title === null &&
      typeof prod.title === 'string' &&
      base.body.prose.toLowerCase().startsWith(prod.title.toLowerCase()),
  },
  {
    id: 'emptied-term',
    why: "WPUS lost its only post when Andrew retagged 813 as WCUS (2026-10-09). WordPress shows an empty archive; Geekity answers 404, Andrew's choice (2026-10-19)",
    match: ({ path, prod, base }, { field }) => path === '/tag/wpus/' && field === 'status' && base.status === 404 && prod.entries?.length === 0,
  },
  {
    id: 'general-dropped',
    why: 'D5: General is dropped and /category/general/ redirects to /',
    match: ({ path }) => path === '/category/general/',
  },
];

const targets = loadTargets();
/** @type {CrawlRecord[]} */
const records = [];
const queue = [...targets];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let raw = queue.shift(); raw !== undefined; raw = queue.shift()) {
      const path = key(raw);
      const kind = kindOf(path);
      const [prod, base] = [await fetchSide(args.prod, raw, kind, false), await fetchSide(args.base, raw, kind, true)];
      const record = { path, raw, kind, prod, base, doc: docs.get(path), wxr: wxr.get(path), diffs: [] };
      record.diffs = compare(record);
      records.push(record);
    }
  }),
);
records.sort((a, b) => (a.path < b.path ? -1 : 1));

const rows = records.map((record) => {
  const verdicts = record.diffs.map((diff) => ({ diff, category: CATEGORIES.find((c) => c.match(record, diff)) }));
  const unmatched = verdicts.filter(({ category }) => category === undefined);
  const outcome = record.diffs.length === 0 ? 'ok' : unmatched.length === 0 ? 'accepted' : 'fail';
  const why =
    outcome === 'ok'
      ? ''
      : outcome === 'accepted'
        ? [...new Set(verdicts.map(({ category }) => category.id))].join(',')
        : unmatched.map(({ diff }) => `${diff.field}: ${diff.detail}`).join('; ');
  return { record, verdicts, outcome, why };
});

const cell = (value) => String(value ?? '').replace(/[\t\n]/g, ' ');
const side = (s, kind) =>
  s.status !== 200
    ? `${s.status}`
    : kind === 'entry'
      ? `${s.hop ? `301 ${s.hop} | ` : ''}${JSON.stringify(s.title)} | ${s.published} | ${s.body.prose.split(' ').length} words`
      : `${s.hop ? `301 ${s.hop} | ` : ''}${s.entries.length} posts`;
const tsv =
  ['path\tkind\tsource\tprod\tbase\tdiffs\toutcome\twhy', ...rows.map(({ record, verdicts, outcome, why }) =>
    [
      record.path,
      record.kind,
      [record.doc?.file, record.doc?.bodySource, record.wxr && `wp ${record.wxr.id}`].filter(Boolean).join(' '),
      side(record.prod, record.kind),
      side(record.base, record.kind),
      verdicts.map(({ diff, category }) => `${diff.field}${category ? `=${category.id}` : ''}`).join(','),
      outcome,
      why,
    ].map(cell).join('\t'),
  )].join('\n') + '\n';
mkdirSync(dirname(REPORT_FILE), { recursive: true });
writeFileSync(REPORT_FILE, tsv);

const count = (outcome) => rows.filter((row) => row.outcome === outcome).length;
const kinds = [...new Set(records.map((r) => r.kind))].map((k) => `${k} ${records.filter((r) => r.kind === k).length}`);
console.log(`crawled ${records.length} paths (${kinds.join(', ')}): ok ${count('ok')}, accepted ${count('accepted')}, fail ${count('fail')}`);
for (const category of CATEGORIES) {
  const hits = rows.filter(({ verdicts }) => verdicts.some((v) => v.category === category)).length;
  console.log(`accepted ${category.id}: ${hits} (${category.why})`);
}
const edited = records.filter(editedAfterExport).map((r) => `${r.path} (${r.prod.updated})`);
console.log(`edited on prod after the export: ${edited.length ? edited.join(', ') : 'none'}`);
const fields = new Map();
for (const { verdicts, outcome } of rows) {
  if (outcome !== 'fail') continue;
  for (const { diff, category } of verdicts) if (category === undefined) fields.set(diff.field, (fields.get(diff.field) ?? 0) + 1);
}
console.log(`unexplained diffs by field: ${[...fields].map(([f, n]) => `${f} ${n}`).join(', ') || 'none'}`);
// D2 took the 11ty markdown only where its text matched WordPress's, so these
// bodies should show no prose diff at all.
const eleventy = records.filter((r) => r.doc?.bodySource === '11ty');
const eleventyProse = eleventy.filter((r) => r.diffs.some((d) => d.field === 'prose')).map((r) => r.path);
console.log(`D2 11ty bodies: ${eleventy.length}, with a prose diff: ${eleventyProse.length ? eleventyProse.join(' ') : 0}`);
for (const { record, outcome, why } of rows) if (outcome !== 'ok') console.log(`${outcome} ${record.path}: ${why}`);
process.exit(count('fail') > 0 ? 1 : 0);
