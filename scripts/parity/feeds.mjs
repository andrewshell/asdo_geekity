#!/usr/bin/env node
// Phase 7's feed diff. Every feed in the baseline's feed-guids.tsv is read from
// the base and compared item by item (guid text, order, date instant, link);
// the live prod feeds are compared to the same baseline for information.
// Writes the base's rows to parity-feed-guids.tsv in the baseline's format,
// and the verdicts to parity-feeds.tsv. With --capture-prod <out.tsv> it only
// writes prod's rows (and each feed's XML beside them), for phase 8 step 5.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { LOCAL, key } from '../redirects/site.mjs';

const { values: args } = parseArgs({
  options: {
    base: { type: 'string', default: 'http://127.0.0.1:3018' },
    prod: { type: 'string', default: 'https://andrewshell.org' },
    baseline: { type: 'string', default: join(LOCAL, 'snapshot/baseline') },
    'capture-prod': { type: 'string' },
  },
});
const CONTENT = resolve(dirname(fileURLToPath(import.meta.url)), '../../content');
const ROWS_FILE = join(LOCAL, 'reports/parity-feed-guids.tsv');
const REPORT_FILE = join(LOCAL, 'reports/parity-feeds.tsv');
const BASELINE_TSV = join(args.baseline, 'feed-guids.tsv');
const TSV_HEADER = 'feed\tguid\tdate\tlink';

function feedPath(name) {
  if (name === 'feed.xml') return '/feed/';
  if (name === 'feed_atom.xml') return '/feed/atom/';
  if (name === 'comments_feed.xml') return '/comments/feed/';
  const category = name.match(/^category_(.+)_feed\.xml$/);
  if (category) return `/category/${category[1]}/feed/`;
  throw new Error(`no path for baseline feed ${name}`);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(text) {
  const cdata = text.trim().match(/^<!\[CDATA\[([\s\S]*)\]\]>$/);
  if (cdata) return cdata[1];
  return text.trim().replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (entity, name) =>
    name[0] !== '#'
      ? (ENTITIES[name] ?? entity)
      : String.fromCodePoint(name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))),
  );
}
const attributes = (text) =>
  Object.fromEntries([...text.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)].map(([, name, , value]) => [name, decode(value)]));
function element(block, tag) {
  const match = block.match(new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`));
  return match === null ? undefined : { attrs: attributes(match[1] ?? ''), text: decode(match[2]) };
}
// Item bodies hold arbitrary HTML, which must not be mistaken for item fields.
const BODIES = /<(content:encoded|content|description|summary)\b[\s\S]*?<\/\1>/g;

/** A feed's items in document order: RSS `guid`/`pubDate`/`link`, Atom `id`/`published`/alternate link. */
function parseFeed(xml, feed) {
  if (/<rss\b/.test(xml)) {
    return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)].map(([, raw]) => {
      const block = raw.replace(BODIES, '');
      const guid = element(block, 'guid');
      return {
        feed,
        guid: guid?.text ?? '',
        date: element(block, 'pubDate')?.text ?? '',
        link: element(block, 'link')?.text ?? '',
        isPermaLink: guid?.attrs.isPermaLink ?? 'true',
      };
    });
  }
  return [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/g)].map(([, raw]) => {
    const block = raw.replace(BODIES, '');
    const links = [...block.matchAll(/<link\b([^>]*?)\/?>/g)].map(([, attrs]) => attributes(attrs));
    const alternate = links.find((link) => (link.rel ?? 'alternate') === 'alternate');
    return {
      feed,
      guid: element(block, 'id')?.text ?? '',
      date: element(block, 'published')?.text ?? '',
      link: alternate?.href ?? '',
    };
  });
}

const instant = (date) => {
  const time = new Date(date);
  return Number.isNaN(time.getTime()) ? `unparsed ${date}` : time.toISOString();
};

const toTsv = (rows) => [TSV_HEADER, ...rows.map((r) => [r.feed, r.guid, r.date, r.link].join('\t'))].join('\n') + '\n';

async function get(origin, path) {
  try {
    const response = await fetch(new URL(path, origin), { redirect: 'manual', headers: { 'User-Agent': 'asdo-parity-check' } });
    const body = await response.text();
    const location = response.headers.get('location');
    if (location === null) return { path, status: response.status, body };
    // Only the path is kept: on staging an absolute andrewshell.org location must stay on the base.
    const target = new URL(location, new URL(path, 'http://site.invalid'));
    return { path, status: response.status, body, location: `${target.pathname}${target.search}` };
  } catch (error) {
    return { path, status: 0, body: '', error: error.cause?.code ?? error.message };
  }
}

/** A feed read with its redirect chain followed by path, and its items when it ends on a 200. */
async function capture(origin, name, path = feedPath(name)) {
  const hops = [];
  let response = await get(origin, path);
  while (response.location !== undefined && response.status >= 300 && response.status < 400 && hops.length < 5) {
    hops.push(response);
    response = await get(origin, response.location);
  }
  return { hops, final: response, rows: response.status === 200 ? parseFeed(response.body, name) : [] };
}

const describeStatus = ({ status, error }) => (status === 0 ? `no response (${error})` : String(status));

if (args['capture-prod'] !== undefined) {
  const out = resolve(args['capture-prod']);
  const names = [...new Set(loadBaselineRows().map((r) => r.feed))];
  const rows = [];
  let failed = 0;
  mkdirSync(dirname(out), { recursive: true });
  for (const name of names) {
    const { hops, final, rows: items } = await capture(args.prod, name);
    if (final.status !== 200 || hops.length > 0) {
      failed++;
      console.log(`${name}: ${[...hops, final].map(describeStatus).join(' -> ')} at ${final.path}`);
      continue;
    }
    writeFileSync(join(dirname(out), name), final.body);
    rows.push(...items);
    console.log(`${name}: ${items.length} items`);
  }
  writeFileSync(out, toTsv(rows));
  console.log(`wrote ${rows.length} rows to ${out}`);
  process.exit(failed > 0 ? 1 : 0);
}

function loadBaselineRows() {
  const [header, ...lines] = readFileSync(BASELINE_TSV, 'utf8').trim().split('\n');
  if (header !== TSV_HEADER) throw new Error(`${BASELINE_TSV}: unexpected header ${header}`);
  return lines.map((line) => {
    const [feed, guid, date, link] = line.split('\t');
    return { feed, guid, date, link };
  });
}

/**
 * The baseline rows per feed, with isPermaLink from the raw XML beside the
 * TSV. Parsing that XML must reproduce the TSV exactly, which proves the
 * parser reads feeds the way the baseline capture did.
 */
function loadBaseline() {
  const feeds = new Map();
  for (const row of loadBaselineRows()) {
    if (!feeds.has(row.feed)) feeds.set(row.feed, []);
    feeds.get(row.feed).push(row);
  }
  for (const [name, rows] of feeds) {
    const parsed = parseFeed(readFileSync(join(args.baseline, name), 'utf8'), name);
    const same =
      parsed.length === rows.length &&
      parsed.every((p, i) => p.guid === rows[i].guid && p.date === rows[i].date && p.link === rows[i].link);
    if (!same) throw new Error(`parsing ${name} does not reproduce its rows in ${BASELINE_TSV}`);
    rows.forEach((row, i) => (row.isPermaLink = parsed[i].isPermaLink));
  }
  return feeds;
}

/**
 * Item-level differences of `actual` from `expected`, one unit per guid, in
 * expected order and then the added ones. Order is judged among the guids
 * both hold, so one added or removed item doesn't shift every other row.
 */
function diffItems(expected, actual) {
  const actualByGuid = new Map(actual.map((row) => [row.guid, row]));
  const expectedGuids = new Set(expected.map((row) => row.guid));
  const expectedCommon = expected.map((r) => r.guid).filter((g) => actualByGuid.has(g));
  const actualCommon = actual.map((r) => r.guid).filter((g) => expectedGuids.has(g));
  const units = expected.map((e) => {
    const a = actualByGuid.get(e.guid);
    if (a === undefined) return { guid: e.guid, row: e, diffs: [{ kind: 'removed', detail: 'missing' }] };
    const diffs = [];
    const at = actualCommon.indexOf(e.guid);
    if (expectedCommon[at] !== e.guid) {
      diffs.push({ kind: 'order', detail: `item ${actual.indexOf(a) + 1}, baseline item ${expected.indexOf(e) + 1}` });
    }
    if (instant(e.date) !== instant(a.date)) diffs.push({ kind: 'date', detail: `date ${a.date}, baseline ${e.date}` });
    if (e.link !== a.link) {
      diffs.push({ kind: key(e.link) === key(a.link) ? 'link-case' : 'link', detail: `link ${a.link}, baseline ${e.link}` });
    }
    if (e.isPermaLink !== undefined && a.isPermaLink !== undefined && e.isPermaLink !== a.isPermaLink) {
      diffs.push({ kind: 'ispermalink', guid: a.guid, link: a.link, actual: a.isPermaLink, detail: `isPermaLink ${a.isPermaLink}, baseline ${e.isPermaLink}` });
    }
    return { guid: e.guid, row: a, diffs };
  });
  for (const a of actual) {
    if (!expectedGuids.has(a.guid)) units.push({ guid: a.guid, row: a, diffs: [{ kind: 'added', detail: 'not in the baseline' }] });
  }
  return units;
}

/** Response-level differences: any redirect hop, and a final status other than 200. */
const responseDiffs = ({ hops, final }) => [
  ...hops.map((hop, i) => ({
    kind: 'hop',
    status: hop.status,
    from: hop.path,
    to: hop.location,
    next: (hops[i + 1] ?? final).status,
    detail: `${hop.status} ${hop.path} -> ${hop.location} (${describeStatus(hops[i + 1] ?? final)})`,
  })),
  ...(final.status === 200 ? [] : [{ kind: 'status', detail: `${describeStatus(final)} at ${final.path}` }]),
];

/** Outliers that are expected, each with the decision that accepts it. A difference none matches is a fail. */
const CATEGORIES = [
  {
    id: 'term-case',
    why: "WordPress served the category feed at its lowercase slug; Geekity answers one 301 to the term's own spelling (/category/rsscloud/feed/ -> /category/rssCloud/feed/), which feed readers follow (TASK-339)",
    match: (d) =>
      d.check === 'base' && d.kind === 'hop' && d.status === 301 && d.next === 200 &&
      d.to !== d.from && d.to.toLowerCase() === d.from.toLowerCase() && /^\/category\//.test(d.from),
  },
  {
    id: 'general-dropped',
    why: 'D5: General is dropped, and /category/general/feed/ answers one 301 to /',
    match: (d) => d.check === 'base' && d.kind === 'hop' && d.status === 301 && d.next === 200 && d.from === '/category/general/feed/' && d.to === '/',
  },
  {
    id: 'comments-migrated',
    why: 'TASK-336: every imported comment is migrated and in no feed, so the comments feed holds nothing readers would see as new; it does not match prod by design (Andrew, 2026-10-10)',
    match: (d) => d.check === 'base' && d.kind === 'comments' && d.count === 0,
  },
  {
    id: 'link-percent-case',
    why: "TASK-314: post 753's permalink is %E2%99%A5 here and %e2%99%a5 on WordPress; key() decodes both to one path",
    match: (d) => d.kind === 'link-case',
  },
  {
    id: 'ispermalink',
    why: 'Geekity prints isPermaLink="true" when the guid is the permalink, where WordPress printed false; readers key on the guid text, which matches (Andrew, 2026-10-18)',
    match: (d) => d.kind === 'ispermalink' && d.actual === 'true' && d.guid === d.link,
  },
  {
    id: 'prod-moved-since-export',
    why: 'live prod differs from the 2026-10-08 baseline where the baseline matches the base: prod moved after the export; re-capture before cutover (phase 8 step 5)',
    match: (d) => d.check === 'live' && d.baseMatches === true && d.kind !== 'status' && d.kind !== 'hop',
  },
];

const results = [];
function record(check, feed, row, diffs, note = '') {
  const verdicts = diffs.map((d) => {
    const category = CATEGORIES.find((c) => c.match({ check, ...d }));
    return { category, text: category === undefined ? d.detail : `${category.id}: ${d.detail}` };
  });
  const outcome = verdicts.some((v) => v.category === undefined) ? 'fail' : verdicts.length > 0 ? 'accepted' : 'ok';
  const why = verdicts.length > 0 ? verdicts.map((v) => v.text).join('; ') : note;
  results.push({ check, feed, guid: row?.guid ?? '', date: row?.date ?? '', link: row?.link ?? '', outcome, why, verdicts });
}

const baseline = loadBaseline();
const siteFeedSize = JSON.parse(readFileSync(join(CONTENT, '_data/site.json'), 'utf8')).feedSize;
const baseRows = [];
const baseFeeds = new Map();

for (const [name, expected] of baseline) {
  const read = await capture(args.base, name);
  baseFeeds.set(name, read);
  baseRows.push(...read.rows);
  const diffs = responseDiffs(read);
  const summary = `${describeStatus(read.final)} at ${read.final.path}, ${read.rows.length} items`;
  if (name === 'comments_feed.xml') {
    if (read.final.status === 200) {
      diffs.push({ kind: 'comments', count: read.rows.length, detail: `${read.rows.length} items, prod's baseline held ${expected.length}` });
    }
    record('base', name, undefined, diffs, summary);
    continue;
  }
  if (name === 'category_general_feed.xml' && read.hops.length === 0) {
    diffs.push({ kind: 'general', detail: `${summary}, where D5 needs one 301 to /` });
  }
  record('base', name, undefined, diffs, summary);
  if (name === 'category_general_feed.xml' || read.final.status !== 200) continue;
  for (const unit of diffItems(expected, read.rows)) record('base', name, unit.row, unit.diffs);
}

const feedItems = baseFeeds.get('feed.xml').rows.length;
record(
  'base-feed-size',
  'feed.xml',
  undefined,
  feedItems === siteFeedSize && siteFeedSize === 10 ? [] : [{ kind: 'feed-size', detail: `${feedItems} items, feedSize ${siteFeedSize}, WordPress served 10` }],
  `${feedItems} items, feedSize ${siteFeedSize}`,
);

const commentFiles = readdirSync(join(CONTENT, '_data/comments')).filter((f) => f.endsWith('.json')).sort();
for (const file of commentFiles) {
  const { post } = JSON.parse(readFileSync(join(CONTENT, '_data/comments', file), 'utf8'));
  const read = await capture(args.base, `${post}feed/`, `${post}feed/`);
  const diffs = responseDiffs(read);
  if (read.rows.length > 0) diffs.push({ kind: 'post-comments', detail: `${read.rows.length} items: ${read.rows.map((r) => r.guid).join(' ')}` });
  record('base-post-comments', `${post}feed/`, undefined, diffs, `${describeStatus(read.final)}, 0 items`);
}

const baseFailed = new Set(results.filter((r) => r.check === 'base' && r.outcome === 'fail').map((r) => `${r.feed}\t${r.guid}`));
const baseMatches = (feed, guid) => !baseFailed.has(`${feed}\t`) && !baseFailed.has(`${feed}\t${guid}`);

// After the switch prod is the base itself, so there is nothing to learn from it.
for (const [name, expected] of new URL(args.prod).origin === new URL(args.base).origin ? [] : baseline) {
  const read = await capture(args.prod, name);
  record('live', name, undefined, responseDiffs(read), `${describeStatus(read.final)} at ${read.final.path}, ${read.rows.length} items`);
  if (read.final.status !== 200) continue;
  for (const unit of diffItems(expected, read.rows)) {
    if (unit.diffs.length === 0) continue;
    record('live', name, unit.row, unit.diffs.map((d) => ({ ...d, baseMatches: baseMatches(name, unit.guid) })));
  }
}

mkdirSync(dirname(REPORT_FILE), { recursive: true });
writeFileSync(ROWS_FILE, toTsv(baseRows));
writeFileSync(
  REPORT_FILE,
  ['check\tfeed\tguid\tdate\tlink\toutcome\twhy', ...results.map((r) => [r.check, r.feed, r.guid, r.date, r.link, r.outcome, r.why].join('\t'))].join('\n') + '\n',
);

const count = (rows, outcome) => rows.filter((r) => r.outcome === outcome).length;
const totals = (rows) => `${rows.length} checked, ok ${count(rows, 'ok')}, accepted ${count(rows, 'accepted')}, fail ${count(rows, 'fail')}`;
console.log(`wrote ${baseRows.length} base rows to ${ROWS_FILE}`);
console.log(`total: ${totals(results)}`);
for (const check of ['base', 'live']) {
  for (const name of baseline.keys()) {
    console.log(`  ${check} ${name}: ${totals(results.filter((r) => r.check === check && r.feed === name))}`);
  }
}
console.log(`  base-feed-size: ${totals(results.filter((r) => r.check === 'base-feed-size'))}`);
console.log(`  base-post-comments: ${totals(results.filter((r) => r.check === 'base-post-comments'))}`);
for (const category of CATEGORIES) {
  const hits = results.flatMap((r) => r.verdicts).filter((v) => v.category === category).length;
  if (hits > 0) console.log(`accepted ${category.id}: ${hits} (${category.why})`);
}
for (const r of results.filter((row) => row.outcome !== 'ok')) {
  console.log(`${r.outcome}\t${r.check}\t${r.feed}\t${r.guid}\t${r.why}`);
}
process.exit(count(results, 'fail') > 0 ? 1 : 0);
