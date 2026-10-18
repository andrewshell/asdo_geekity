#!/usr/bin/env node
// Phase 7's ActivityPub diff: the 21 federated post objects, a sample of the
// published-but-never-federated ones, the actor and webfinger, each compared
// between the base and live prod (and the saved baselines where they exist).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { parseDocument } from '../overlay/document.mjs';
import { LOCAL, key } from '../redirects/site.mjs';

const { values: args } = parseArgs({
  options: {
    base: { type: 'string', default: 'http://127.0.0.1:3018' },
    prod: { type: 'string', default: 'https://andrewshell.org' },
  },
});
const REPORT_FILE = join(LOCAL, 'reports/parity-ap.tsv');
const BASELINE = join(LOCAL, 'snapshot/baseline');
const POSTS = resolve(dirname(new URL(import.meta.url).pathname), '../../content/posts');

const AP = 'application/activity+json';
const PROD_ACTOR = '/?author=2';
const GEEKITY_DEFAULT_ACTOR = 'https://andrewshell.org/author/andrew/';
const WEBFINGER = '/.well-known/webfinger?resource=acct:andrew@andrewshell.org';
const UNFEDERATED_SAMPLE = 6;

const posts = readdirSync(POSTS)
  .filter((name) => name.endsWith('.md'))
  .map((name) => ({ name, front: parseDocument(readFileSync(join(POSTS, name), 'utf8'), name).front }))
  .filter(({ front }) => front.activitypub?.id !== undefined)
  .map(({ name, front }) => ({
    name,
    path: key(front.activitypub.id),
    id: front.activitypub.id.split('?p=')[1],
    federated: front.activitypub.published !== undefined,
  }));
const federated = posts.filter((p) => p.federated);
const unfederated = posts.filter((p) => !p.federated);
// Posts Andrew set to "local" visibility in the WordPress ActivityPub plugin:
// WordPress answers their ?p= as HTML, not as an object.
const localVisibility = new Set(
  [...readFileSync(join(LOCAL, 'andrewshell039sweblog.WordPress.2026-10-08.xml'), 'utf8').matchAll(/<item>([\s\S]*?)<\/item>/g)]
    .filter(([, item]) => /<wp:meta_key><!\[CDATA\[activitypub_content_visibility\]\]><\/wp:meta_key>\s*<wp:meta_value><!\[CDATA\[local\]\]><\/wp:meta_value>/.test(item))
    .map(([, item]) => item.match(/<wp:post_id>(\d+)<\/wp:post_id>/)[1]),
);
const sample = Array.from({ length: UNFEDERATED_SAMPLE }, (_, i) =>
  unfederated[Math.floor((i * unfederated.length) / UNFEDERATED_SAMPLE)],
);

const baselines = new Map();
for (const id of ['813', '1130']) baselines.set(id, JSON.parse(readFileSync(join(BASELINE, `ap_post_${id}.json`), 'utf8')));

// One slot per origin keeps prod at concurrency 1 and the local site at 1.
const lanes = new Map();
function inLane(origin, task) {
  const next = (lanes.get(origin) ?? Promise.resolve()).then(task, task);
  lanes.set(origin, next.catch(() => {}));
  return next;
}

/**
 * GET a root-relative path, following root-relative redirects only: an
 * absolute andrewshell.org Location is resolved against the same origin, so
 * staging never leaks to prod.
 */
async function get(origin, path, accept = AP) {
  return inLane(origin, async () => {
    let current = path;
    for (let hop = 0; hop < 5; hop++) {
      const response = await fetch(new URL(current, origin), {
        redirect: 'manual',
        headers: { Accept: accept, 'User-Agent': 'asdo-parity-check' },
      });
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location !== null) {
        await response.arrayBuffer();
        current = key(new URL(location, new URL(current, origin)).href.replace(new URL(origin).origin, ''));
        continue;
      }
      const type = (response.headers.get('content-type') ?? '').split(';')[0].trim();
      const text = await response.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: response.status, type, json, hops: hop };
    }
    throw new Error(`${origin}${path}: too many redirects`);
  });
}

const instant = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : v);
// Links compare as exact strings, since a peer keys objects by the id text.
const exact = (v) => v;
const asList = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
// The plugin serves WordPress's /wp-content/uploads/ at /uploads/, and WordPress
// attached a resized copy (name-768x1024.jpg) where Geekity attaches the original.
const upload = (url) => key(url).replace(/^\/wp-content\/uploads\//, '/uploads/').replace(/-\d+x\d+(\.\w+)$/, '$1');
const attachments = (v) => asList(v).map((a) => `${a.type} ${upload(typeof a.url === 'string' ? a.url : a.url?.href)}`).sort().join(', ');
const text = (v) => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v));

/** How each compared post field is normalised: same normal form means same field. */
const POST_FIELDS = {
  id: exact,
  type: exact,
  url: exact,
  attributedTo: exact,
  published: instant,
  updated: instant,
  attachment: attachments,
};

const ACTOR_FIELDS = {
  id: exact,
  preferredUsername: exact,
  name: exact,
  inbox: exact,
  outbox: exact,
  followers: exact,
  'publicKey.id': exact,
  url: exact,
  icon: (v) => (v === undefined ? undefined : `${v.type} ${v.url}`),
};

const [baseFinger, prodFinger] = await Promise.all([get(args.base, WEBFINGER, 'application/jrd+json'), get(args.prod, WEBFINGER, 'application/jrd+json')]);
const savedFinger = JSON.parse(readFileSync(join(BASELINE, 'webfinger.json'), 'utf8'));
const self = (finger) => finger?.links?.find((l) => l.rel === 'self' && l.type === AP)?.href;
const baseActorId = self(baseFinger.json);

const actorNotImported = baseActorId === GEEKITY_DEFAULT_ACTOR;

/**
 * Differences that are expected, each with the decision that accepts it. A
 * row is `{ unit, field, base, prod }`; any difference no category matches
 * fails.
 */
const CATEGORIES = [
  {
    id: 'escape-case',
    why: 'post 753 links its permalink with %E2%99%A5 where WordPress printed %e2%99%a5; one path to Geekity (TASK-314)',
    match: ({ unit, field, base, prod }) => unit === 'post ?p=753' && field === 'url' && key(base) === key(prod),
  },
  {
    id: 'edited-after-export',
    why: 'Andrew edited post 813 on WordPress on 2026-10-09, after the 2026-10-08 export; the cutover export carries the new updated',
    match: ({ unit, field }) => unit === 'post ?p=813' && field === 'updated',
  },
  {
    id: 'profile-avatar',
    why: "the actor's avatar is the home page photo Andrew set on the andrew profile (2026-10-11) where WordPress served his Gravatar",
    match: ({ unit, field, base, prod }) =>
      unit === 'actor' && field === 'icon' && base.includes('/uploads/2026/03/andrew-004.jpg') && prod.includes('secure.gravatar.com/avatar/'),
  },
  {
    id: 'wordpress-local-visibility',
    why: "WordPress answered a post set to local visibility as HTML; Geekity serves its object on request but never sends it to followers (Andrew accepted, 2026-10-18)",
    match: ({ unit, field, base, prod }) =>
      field === 'content-type' && base === AP && prod === 'text/html' && localVisibility.has(unit.replace('unfederated ?p=', '')),
  },
  {
    id: 'attachment-not-in-body',
    why: "post 461: WordPress attached a third screenshot the post doesn't show; Geekity attaches the two it does (Andrew accepted, 2026-10-18)",
    match: ({ unit, field, base, prod }) => {
      if (unit !== 'post ?p=461' || field !== 'attachment') return false;
      const theirs = attachments(JSON.parse(prod)).split(', ');
      return attachments(JSON.parse(base)).split(', ').every((a) => theirs.includes(a));
    },
  },
  {
    id: 'actor-endpoints-moved',
    why: "Geekity's actor names its own inbox, outbox and followers URLs; WordPress's /wp-json/ ones, which followers cached, still answer on the base through plugin-wordpress (checked by request)",
    match: ({ unit, field }) => !actorNotImported && unit === 'actor' && oldEndpointServed[field] === true,
  },
  {
    id: 'actor-not-imported-yet',
    why: "the base's actor is Geekity's default /author/andrew/ until `import wordpress-actor --actor-id https://andrewshell.org/?author=2` (cutover step 4); matches only while the base's actor id is that default",
    match: ({ unit, field }) =>
      actorNotImported &&
      ((unit.startsWith('post ') && field === 'attributedTo') ||
        unit === 'actor' ||
        (unit.startsWith('webfinger') && ['aliases', 'self'].includes(field))),
  },
];

const rows = [];
function compare(unit, field, base, prod, normalise) {
  const same = JSON.stringify(normalise(base)) === JSON.stringify(normalise(prod));
  const row = { unit, field, base: text(base), prod: text(prod) };
  if (same) return rows.push({ ...row, outcome: 'ok', why: '' });
  const category = CATEGORIES.find((c) => c.match(row));
  rows.push(category === undefined
    ? { ...row, outcome: 'fail', why: `differs: ${text(normalise(base))} vs ${text(normalise(prod))}` }
    : { ...row, outcome: 'accepted', why: category.id });
}
const record = (unit, field, base, prod) => rows.push({ unit, field, base: text(base), prod: text(prod), outcome: 'ok', why: 'recorded, not compared' });

const pick = (json, field) => field.split('.').reduce((v, part) => v?.[part], json);

function compareResponse(unit, base, prod) {
  compare(unit, 'status', base.status, prod.status, exact);
  compare(unit, 'content-type', base.type, prod.type, exact);
}

await Promise.all(federated.map(async (post) => {
  const [base, prod] = await Promise.all([get(args.base, post.path), get(args.prod, post.path)]);
  const unit = `post ?p=${post.id}`;
  compareResponse(unit, base, prod);
  for (const [field, normalise] of Object.entries(POST_FIELDS)) compare(unit, field, base.json?.[field], prod.json?.[field], normalise);
  record(unit, 'content length', base.json?.content?.length, prod.json?.content?.length);
  const saved = baselines.get(post.id);
  if (saved !== undefined) {
    for (const field of ['id', 'url', 'published', 'updated']) {
      compare(`baseline ?p=${post.id}`, field, base.json?.[field], saved[field], POST_FIELDS[field]);
    }
  }
}));

await Promise.all(sample.map(async (post) => {
  const [base, prod] = await Promise.all([get(args.base, post.path), get(args.prod, post.path)]);
  const unit = `unfederated ?p=${post.id}`;
  compareResponse(unit, base, prod);
  compare(unit, 'hops', base.hops, prod.hops, exact);
}));

const actorPath = baseActorId === undefined ? undefined : key(baseActorId);
const [baseActor, prodActor] = await Promise.all([
  actorPath === undefined ? { status: 0, type: '', json: undefined } : get(args.base, actorPath),
  get(args.prod, PROD_ACTOR),
]);
compareResponse('actor', baseActor, prodActor);

// Followers' servers cached WordPress's endpoint URLs, so where the base's
// actor names its own, the old ones must still answer on the base: the
// collections by GET, the inbox by taking a POST (an unsigned one is refused,
// but not as a missing route).
const oldEndpointServed = {};
for (const field of ['inbox', 'outbox', 'followers']) {
  const old = pick(prodActor.json, field);
  if (typeof old !== 'string' || old === pick(baseActor.json, field)) continue;
  const path = key(old);
  oldEndpointServed[field] = field === 'inbox'
    ? await inLane(args.base, async () => {
        const response = await fetch(new URL(path, args.base), {
          method: 'POST',
          headers: { 'Content-Type': AP, 'User-Agent': 'asdo-parity-check' },
          body: '{}',
        });
        await response.arrayBuffer();
        return response.status >= 400 && response.status < 500 && response.status !== 404;
      })
    : await get(args.base, path).then((r) => r.status === 200 && r.type === AP && r.json?.id === old);
}

for (const [field, normalise] of Object.entries(ACTOR_FIELDS)) compare('actor', field, pick(baseActor.json, field), pick(prodActor.json, field), normalise);

const aliases = (v) => asList(v).sort();
for (const [unit, other] of [['webfinger vs prod', prodFinger.json], ['webfinger vs baseline', savedFinger]]) {
  compare(unit, 'subject', baseFinger.json?.subject, other?.subject, exact);
  compare(unit, 'aliases', baseFinger.json?.aliases, other?.aliases, aliases);
  compare(unit, 'self', self(baseFinger.json), self(other), exact);
}

const order = (row) => [row.unit.split(' ')[0], Number(row.unit.split('?p=')[1] ?? 0), row.unit];
rows.sort((a, b) => {
  const [ka, kb] = [order(a), order(b)];
  return ka[0].localeCompare(kb[0]) || ka[1] - kb[1] || ka[2].localeCompare(kb[2]);
});

const clean = (s) => s.replace(/[\t\n]/g, ' ');
mkdirSync(dirname(REPORT_FILE), { recursive: true });
writeFileSync(
  REPORT_FILE,
  ['unit\tfield\tbase\tprod\toutcome\twhy', ...rows.map((r) => [r.unit, r.field, r.base, r.prod, r.outcome, r.why].map(clean).join('\t'))].join('\n') + '\n',
);

const count = (outcome) => rows.filter((r) => r.outcome === outcome).length;
console.log(`checked ${federated.length} federated posts, ${sample.length} of ${unfederated.length} unfederated, the actor and webfinger: ${rows.length} fields, ok ${count('ok')}, accepted ${count('accepted')}, fail ${count('fail')}`);
for (const category of CATEGORIES) {
  const hits = rows.filter((r) => r.why === category.id).length;
  if (hits > 0) console.log(`accepted ${category.id}: ${hits} (${category.why})`);
}
for (const r of rows.filter((r) => r.outcome !== 'ok')) {
  console.log(`  ${r.outcome}\t${r.unit}\t${r.field}\t${r.why}\n      base: ${r.base.slice(0, 200)}\n      prod: ${r.prod.slice(0, 200)}`);
}
process.exit(count('fail') > 0 ? 1 : 0);
