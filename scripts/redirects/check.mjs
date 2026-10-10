#!/usr/bin/env node
// Phase 4's check against the running local site. Every baseline URL, every
// Caddy and Netlify `from` and every legacy.json entry must answer 200, or one
// 301 to a 200, and where prod answered 200 or 301 the local site must end on
// the same path. Outliers go to _local/reports/redirects-check.tsv; any that no
// accepted category explains makes the exit code non-zero.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

import {
  LEGACY_FILE,
  LOCAL,
  key,
  loadBaseline,
  loadCaddy,
  loadD1,
  loadNetlify,
  loadSite,
  loadWordpressRedirects,
} from './site.mjs';

const { values: args } = parseArgs({ options: { base: { type: 'string', default: 'http://127.0.0.1:3018' } } });
const REPORT_FILE = join(LOCAL, 'reports/redirects-check.tsv');

const site = loadSite();
const baseline = loadBaseline();
const caddy = loadCaddy();
const netlify = loadNetlify();
const legacy = new Map(Object.entries(JSON.parse(readFileSync(LEGACY_FILE, 'utf8'))).map(([f, t]) => [key(f), key(t)]));
const wordpress = loadWordpressRedirects();

const drafts = new Set(['/2024/10/added-blogroll/', '/notes/how-to-docker-caddy/']);
for (const path of loadD1()) if (site.drafts.has(path)) drafts.add(path);

// The plugin serves WordPress's upload URLs from /uploads/, so prod's
// /wp-content/uploads/x and the local /uploads/x are the same file.
const same = (path) => path.replace(/^\/wp-content\/uploads\//, '/uploads/');

/**
 * Outliers that are expected, each with the reason it is accepted. `gap` marks
 * a Geekity gap that was reported rather than worked around: it is explained,
 * but it still fails the check until Geekity closes it.
 */
const CATEGORIES = [
  {
    id: 'draft-404',
    why: 'D1 draft, WordPress draft 123 or the how-to-docker-caddy draft note, or an old URL that leads to one (one 301 to the draft): 404 until published, as today',
    match: ({ path, targets, local }) =>
      (local.status === 404 && [path, ...targets].some((p) => drafts.has(p))) ||
      (local.status === 301 && local.hop === 404 && drafts.has(local.final)),
  },
  {
    id: 'andrew-alias',
    why: '/andrew/ goes to /about/, as both old hosts sent it; prod\'s headshot post was WordPress guessing from the slug',
    match: ({ path, local }) => path === '/andrew/' && local.status === 301 && local.final === '/about/' && local.hop === 200,
  },
  {
    id: 'rss-proxy',
    why: 'Caddy proxies /rss.xml to rss-proxy before Geekity sees it (D7); not probed locally',
    match: ({ path }) => path === '/rss.xml',
  },
  {
    id: 'tag-rss-feed',
    why: 'WordPress quirk: /tag/rss/feed/ redirected to /tag/feed/; Geekity serves the real tag feed',
    match: ({ path, local }) => path === '/tag/rss/feed/' && local.status === 200,
  },
  {
    id: 'paged-archive',
    why: '/page/N/ and /essays/page/N/ 404: no posts page, /essays/ is the archive (Andrew, 2026-10-10)',
    match: ({ path, local }) => /^\/(essays\/)?page\/\d+\/$/.test(path) && local.status === 404,
  },
  {
    id: 'search-query',
    why: 'search links keep working as pages but ?keywords= and ?s= are not translated (accepted 2026-10-09)',
    match: ({ path, local }) => /^\/(search\/)?\?/.test(path) && local.status === 200,
  },
  {
    id: 'not-found-probe',
    why: 'the baseline\'s deliberate 404 probe',
    match: ({ path, local }) => path === '/this-path-does-not-exist/' && local.status === 404,
  },
  {
    id: 'wordpress-api',
    why: 'WordPress\'s REST and XML-RPC endpoints have no Geekity equivalent (the AP inbox under /wp-json/ is TASK-287, cutover)',
    match: ({ path, local }) => ['/wp-json/', '/xmlrpc.php'].includes(path) && local.status === 404,
  },
  {
    id: 'sitemap-child',
    why: 'Geekity puts every URL in /sitemap.xml and owns the /sitemap-N.xml route, so no redirect can reach /sitemap-1.xml; crawlers re-read /sitemap.xml from robots.txt',
    match: ({ path, local }) => path === '/sitemap-1.xml' && local.status === 404,
  },
  {
    id: 'taxonomy-shadow',
    gap: true,
    why: 'GEEKITY GAP: a path under /category/ or /tag/ whose term nothing carries gets the 404 page before declared redirects are consulted, so D5\'s /category/general/ entries never answer (TASK-339)',
    match: ({ path }) => legacy.has(path) && site.underTaxonomy(path),
  },
  {
    id: 'front-page-ids',
    gap: true,
    why: 'PLUGIN GAP: wordpress.json sends the front page\'s ?p= and ?page_id= to its permalink /home-page/, which Geekity redirects again to /; legacy.json may not repeat those keys (TASK-340)',
    match: ({ path, local }) => wordpress.get(path) === '/home-page/' && local.location === '/home-page/',
  },
  {
    id: 'category-case',
    gap: true,
    why: 'GEEKITY GAP: a category archive is at its exact spelling (/category/rssCloud/), WordPress served its lowercase slug (/category/rsscloud/); reported, not worked around (TASK-339)',
    match: ({ path, local }) => {
      const term = /^\/category\/([^/]+)\//.exec(path)?.[1];
      return local.status === 404 && [...site.categories].some((c) => c !== term && c.toLowerCase() === term);
    },
  },
];

async function request(path) {
  const response = await fetch(new URL(path, args.base), { redirect: 'manual' });
  await response.arrayBuffer();
  const location = response.headers.get('location');
  if (location === null) return { status: response.status };
  const url = new URL(location, new URL(path, args.base));
  return { status: response.status, location: key(`${url.pathname}${url.search}`) };
}

async function probe(path) {
  const first = await request(path);
  if (first.status < 300 || first.status >= 400 || first.location === undefined) return { ...first, final: key(path) };
  const second = await request(first.location);
  return { ...first, hop: second.status, final: first.location };
}

const prodText = (row) => (row === undefined ? '' : [row.status, row.location].filter(Boolean).join(' -> '));
const describe = (r) =>
  r === undefined ? '' : r.location === undefined ? String(r.status) : `${r.status} -> ${r.location} (${r.hop})`;

const baselineByFrom = new Map(baseline.map((r) => [r.from, r]));

/** The path a prod 301 ended on, following the baseline's own later hops. */
function prodFinal(row) {
  let current = row;
  for (let i = 0; i < 10 && current.status === 301; i++) {
    const next = baselineByFrom.get(current.location);
    if (next === undefined || next.status !== 301) return current.location;
    current = next;
  }
  return current.location ?? current.from;
}

const probes = new Map();
const add = (path, origin, extra = {}) => {
  const entry = probes.get(path) ?? { path: key(path), raw: path, origins: new Set(), targets: [] };
  entry.origins.add(origin);
  if (extra.prod) entry.prod = extra.prod;
  if (extra.target) entry.targets.push(extra.target);
  probes.set(path, entry);
};
const blogRule = new Map(caddy.map(({ from, to }) => [from, to]));
for (const row of baseline) add(row.raw, 'baseline', { prod: row, target: row.location });
for (const { raw, to } of caddy) add(raw, 'caddy', { target: to });
for (const { raw, to } of netlify) add(raw, 'netlify', { target: blogRule.get(to) ?? to });
for (const from of legacy.keys()) add(from, 'legacy');

const results = [];
const queue = [...probes.values()];
await Promise.all(
  Array.from({ length: 8 }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      item.local = item.path === '/rss.xml' ? { status: 0 } : await probe(item.raw);
      results.push(item);
    }
  }),
);
results.sort((a, b) => (a.path < b.path ? -1 : 1));

const rows = [];
let deliberate = 0;
for (const item of results) {
  const { path, local, prod } = item;
  const problems = [];
  const shapeOk = local.status === 200 || (local.status === 301 && local.hop === 200);
  if (!shapeOk) problems.push(local.status === 301 ? `chain or dead end: ${describe(local)}` : `status ${local.status}`);

  if (prod?.status === 200 && local.status === 301 && shapeOk) {
    const by = legacy.has(path)
      ? 'legacy.json'
      : wordpress.has(path)
        ? 'wordpress.json'
        : same(path) === local.final
          ? "the plugin's /wp-content/uploads/ route"
          : undefined;
    if (by === undefined) problems.push('prod 200, local redirects without a declared entry');
    else {
      deliberate++;
      rows.push({ path, item, verdict: 'deliberate', detail: `prod 200, now redirected to ${local.final} by ${by}` });
    }
  }
  if (prod?.status === 301 && shapeOk && same(local.final) !== same(prodFinal(prod))) {
    problems.push(`prod ends on ${prodFinal(prod)}, local on ${local.final}`);
  }
  if (legacy.has(path) && !(local.status === 301 && local.location === legacy.get(path))) {
    problems.push(`legacy entry to ${legacy.get(path)} is not what answers (${describe(local)})`);
  }
  if (problems.length === 0) continue;

  const category = CATEGORIES.find((c) => c.match(item));
  rows.push({
    path,
    item,
    verdict: category === undefined ? 'UNEXPLAINED' : category.gap ? `gap:${category.id}` : `accepted:${category.id}`,
    detail: problems.join('; '),
  });
}

const tsv =
  ['path\tsources\tprod\tlocal\tverdict\tdetail', ...rows.map(({ path, item, verdict, detail }) =>
    [path, [...item.origins].join(','), prodText(item.prod), describe(item.local), verdict, detail].join('\t'),
  )].join('\n') + '\n';
mkdirSync(dirname(REPORT_FILE), { recursive: true });
writeFileSync(REPORT_FILE, tsv);

const origins = ['baseline', 'caddy', 'netlify', 'legacy'];
console.log(`probed ${results.length} distinct paths (${origins.map((o) => `${o} ${results.filter((r) => r.origins.has(o)).length}`).join(', ')})`);
const tally = (pred) => results.filter(pred).length;
console.log(`  200: ${tally((r) => r.local.status === 200)}, one 301 to a 200: ${tally((r) => r.local.status === 301 && r.local.hop === 200)}, other: ${tally((r) => !(r.local.status === 200 || (r.local.status === 301 && r.local.hop === 200)))}`);
console.log(`prod 200 now a deliberate redirect: ${deliberate}`);
const outliers = rows.filter(({ verdict }) => verdict !== 'deliberate');
for (const category of CATEGORIES) {
  const hits = outliers.filter(({ verdict }) => verdict.endsWith(`:${category.id}`));
  if (hits.length > 0) console.log(`${category.gap ? 'GAP' : 'accepted'} ${category.id}: ${hits.length} (${category.why})`);
}
const unexplained = outliers.filter(({ verdict }) => verdict === 'UNEXPLAINED');
console.log(`unexplained: ${unexplained.length}`);
for (const { path, detail } of unexplained) console.log(`  ${path}: ${detail}`);
const gaps = outliers.filter(({ verdict }) => verdict.startsWith('gap:'));
process.exit(unexplained.length + gaps.length > 0 ? 1 : 0);
