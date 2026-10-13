#!/usr/bin/env node
// Writes content/_data/redirects/legacy.json: every old URL that reaches
// andrewshell.org (blog.andrewshell.org's Caddy rules, the 11ty Netlify rules,
// WordPress's own 301s and a few fixed entries), each pointing straight at the
// final live path. Reports to _local/reports/redirects.tsv. Exits non-zero and
// writes nothing when a target does not resolve.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  LEGACY_FILE,
  LOCAL,
  hasQuery,
  loadBaseline,
  loadCaddy,
  loadD1,
  loadLegacyAssets,
  loadNetlify,
  loadSite,
  loadWordpressRedirects,
} from './site.mjs';

const REPORT_FILE = join(LOCAL, 'reports/redirects.tsv');

// Earlier wins for the same `from`. Fixed entries are decisions; prod is what
// andrewshell.org answers today; Caddy and Netlify are old-host knowledge.
const PRECEDENCE = ['fixed', 'prod', 'caddy', 'netlify', 'asset'];

const GENERAL_FEEDS = ['', 'feed/', 'feed/atom/', 'feed/rdf/', 'feed/rss/', 'feed/rss2/'];
const FIXED = [
  { from: '/wp-sitemap.xml', to: '/sitemap.xml', why: 'WordPress sitemap index' },
  { from: '/news-sitemap.xml', to: '/sitemap.xml', why: 'Jetpack news sitemap' },
  { from: '/image-sitemap-1.xml', to: '/sitemap.xml', why: 'Jetpack image sitemap' },
  { from: '/feed/rdf/', to: '/feed/', why: 'WordPress RDF feed; Geekity has none' },
  { from: '/uploads/2019/02/resume.pdf', to: '/uploads/2026/03/resume.pdf', why: "11ty's resume; the current one (Andrew)" },
  // Both old hosts sent /andrew/ to /about/; WordPress's answer was a slug guess.
  { from: '/andrew/', to: '/about/', why: "11ty's alias for the about page" },
  {
    from: '/2016/10/lazyarray-officially-part-of-auradi/',
    to: '/2016/10/lazyarray-officially-part-of-aura-di/',
    why: 'the D1 row duplicated WordPress post 307, which spells the slug aura-di',
  },
  {
    from: '/essays/unified-theory-of-goal-setting/',
    to: '/notes/unified-theory-of-goal-setting/',
    why: 'the essay is a notes page',
  },
  ...GENERAL_FEEDS.map((feed) => ({
    from: `/category/general/${feed}`,
    to: '/',
    why: 'D5: General is dropped',
  })),
];

const NEVER = new Map([
  ['/rss.xml', 'Caddy proxies it to rss-proxy before Geekity (D7)'],
  ['/search/', 'search is a core route (accepted: old ?keywords= links open an empty form)'],
]);

const PLANNED_DRAFTS = new Map([
  ['/2024/10/added-blogroll/', 'WordPress draft 123'],
  ['/notes/how-to-docker-caddy/', 'draft note page'],
]);

const site = loadSite();
const wordpress = loadWordpressRedirects();
const baseline = loadBaseline();
const caddy = loadCaddy();
const netlify = loadNetlify();
const d1 = loadD1();
const legacyAssets = loadLegacyAssets();

const allowedDrafts = new Map(PLANNED_DRAFTS);
for (const path of d1) if (site.drafts.has(path)) allowedDrafts.set(path, 'D1 draft');

const liveReason = (path) =>
  hasQuery(path)
    ? undefined
    : (site.liveReason(path) ?? (site.moved.has(path) ? `redirect_from of ${site.moved.get(path)}` : undefined));

// Today blog.andrewshell.org answers a Netlify target with its Caddy rule, or
// sends it on to the same path on andrewshell.org. Its /rss.xml is proxied
// before the rules, so that line never fires there.
const blogRule = new Map(caddy.filter(({ from }) => from !== '/rss.xml').map(({ from, to }) => [from, to]));

/** @type {{ from: string, source: string, raw: string, self?: boolean, note?: string }[]} */
const candidates = [
  ...FIXED.map(({ from, to, why }) => ({ from, source: 'fixed', raw: to, note: why })),
  ...baseline
    .filter(({ status }) => status === 200 || status === 301)
    .map(({ from, status, location }) =>
      status === 200 ? { from, source: 'prod', raw: from, self: true } : { from, source: 'prod', raw: location },
    ),
  ...caddy.map(({ from, to }) => ({ from, source: 'caddy', raw: to })),
  ...legacyAssets.assets.map(({ from, to }) => ({ from, source: 'asset', raw: to, note: '11ty asset, same bytes' })),
  ...netlify.map(({ from, to }) =>
    blogRule.has(to)
      ? { from, source: 'netlify', raw: blogRule.get(to), note: `via blog ${to}` }
      : { from, source: 'netlify', raw: to },
  ),
];

const byFrom = new Map();
for (const candidate of candidates) {
  if (!byFrom.has(candidate.from)) byFrom.set(candidate.from, []);
  byFrom.get(candidate.from).push(candidate);
}
for (const list of byFrom.values()) list.sort((a, b) => PRECEDENCE.indexOf(a.source) - PRECEDENCE.indexOf(b.source));

const chosen = new Map();
for (const [from, [first]] of byFrom) if (!first.self) chosen.set(from, first.raw);

/** The andrewshell.org path a request for `start` ends on, as Geekity will answer it. */
function resolve(start) {
  const seen = new Set();
  for (let path = start; ; ) {
    if (liveReason(path) !== undefined) return { final: path };
    if (site.drafts.has(path)) return { draft: path };
    if (seen.has(path)) return { error: `loops at ${path}` };
    seen.add(path);
    const next = wordpress.get(path) ?? site.moved.get(path) ?? chosen.get(path);
    if (next === undefined) return { error: `${path} is not live and redirects nowhere` };
    path = next;
  }
}

const finalOf = (candidate) => {
  if (candidate.self) return candidate.from;
  const { final, draft } = resolve(candidate.raw);
  return final ?? draft;
};

const rows = [];
const entries = new Map();
const failures = [];
const conflicts = [];

for (const [from, list] of [...byFrom].sort(([a], [b]) => (a < b ? -1 : 1))) {
  const sources = [...new Set(list.map(({ source }) => source))].join(',');
  const row = (to, note) => rows.push({ from, to, sources, note });

  const prod = list.find(({ source }) => source === 'prod');
  if (prod !== undefined) {
    const prodFinal = finalOf(prod);
    for (const old of list.filter(({ source }) => source === 'caddy' || source === 'netlify')) {
      const oldFinal = finalOf(old);
      if (oldFinal !== prodFinal) {
        conflicts.push({ from, source: old.source, old: oldFinal ?? '(unresolved)', prod: prodFinal ?? '(unresolved)', chosen: list[0].source });
      }
    }
  }

  if (NEVER.has(from)) {
    row('', `never: ${NEVER.get(from)}`);
    continue;
  }
  if (wordpress.has(from)) {
    row(wordpress.get(from), 'dropped: already in wordpress.json');
    continue;
  }
  const [first] = list;
  // Geekity ignores a query it does not declare, so prod's 200 for one is
  // matched by the path behind it. A declared query redirect answers before
  // any route, so it is never shadowed.
  const live = first.self && hasQuery(from) ? site.liveReason(from.split('?')[0]) : liveReason(from);
  if (live !== undefined) {
    row('', `dropped: live (${live})`);
    continue;
  }
  if (site.drafts.has(from)) {
    row('', `excluded: permalink of draft ${site.drafts.get(from)}`);
    continue;
  }
  if (first.self) {
    row('', 'no entry: prod served 200 here, and Geekity does not');
    continue;
  }
  const result = resolve(first.raw);
  // An old URL keeps pointing at its draft, as it does today, so publishing the
  // draft fixes the link with no redirect change (D1).
  if (result.draft !== undefined) {
    const why = allowedDrafts.get(result.draft);
    if (why === undefined) failures.push(`${from}: target ${result.draft} is a draft outside the D1 and planned exceptions`);
    entries.set(from, result.draft);
    row(result.draft, `draft target: ${why ?? 'draft'} (404 until published)`);
    continue;
  }
  if (result.error !== undefined) {
    failures.push(`${from} (${first.source} -> ${first.raw}): ${result.error}`);
    continue;
  }
  entries.set(from, result.final);
  row(result.final, ['entry', first.note].filter(Boolean).join('; '));
}

for (const conflict of conflicts) {
  const row = rows.find(({ from }) => from === conflict.from);
  row.note += `; conflict: ${conflict.source} -> ${conflict.old}, prod -> ${conflict.prod}, chose ${conflict.chosen}`;
}

if (failures.length > 0) {
  console.error(`${failures.length} target(s) do not resolve; nothing written:`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}

const json = `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`;
const changed = !existsSync(LEGACY_FILE) || readFileSync(LEGACY_FILE, 'utf8') !== json;
if (changed) writeFileSync(LEGACY_FILE, json);

const tsv = ['from\tto\tsources\tnote', ...rows.map(({ from, to, sources, note }) => [from, to, sources, note].join('\t'))].join('\n') + '\n';
mkdirSync(dirname(REPORT_FILE), { recursive: true });
if (!existsSync(REPORT_FILE) || readFileSync(REPORT_FILE, 'utf8') !== tsv) writeFileSync(REPORT_FILE, tsv);

const count = (predicate) => rows.filter(predicate).length;
const won = {};
const backed = {};
for (const [from, to] of entries) {
  const list = byFrom.get(from);
  won[list[0].source] = (won[list[0].source] ?? 0) + 1;
  for (const source of new Set(list.filter((c) => finalOf(c) === to).map((c) => c.source))) {
    backed[source] = (backed[source] ?? 0) + 1;
  }
}
const perSource = (counts) => PRECEDENCE.map((source) => `${source} ${counts[source] ?? 0}`).join(', ');
console.log(`legacy.json: ${entries.size} entries${changed ? ' (written)' : ' (unchanged)'}`);
console.log(`  by winning source: ${perSource(won)}`);
console.log(`  by every source that agrees: ${perSource(backed)}`);
console.log(`candidates: ${candidates.length} (${PRECEDENCE.map((s) => `${s} ${candidates.filter(({ source }) => source === s).length}`).join(', ')}), ${byFrom.size} distinct paths`);
console.log(`dropped as live: ${count(({ note }) => note.startsWith('dropped: live'))}`);
console.log(`dropped as in wordpress.json: ${count(({ note }) => note.startsWith('dropped: already'))}`);
console.log(`entries to a draft (404 until published): ${count(({ note }) => note.startsWith('draft target'))}`);
console.log(`excluded (draft permalink): ${count(({ note }) => note.startsWith('excluded'))}`);
console.log(`never: ${count(({ note }) => note.startsWith('never'))}`);
console.log(`prod 200 not served by Geekity: ${count(({ note }) => note.startsWith('no entry'))}`);
console.log(`conflicts (prod wins): ${conflicts.length}`);
for (const { from, source, old, prod, chosen: pick } of conflicts) {
  console.log(`  ${from}: ${source} -> ${old}, prod -> ${prod}, chose ${pick}`);
}
const orphans = legacyAssets.orphans.filter((path) => !entries.has(path));
console.log(`11ty assets with no copy here (404 on prod today, left as 404): ${orphans.length}`);
for (const path of orphans) console.log(`  ${path}`);
