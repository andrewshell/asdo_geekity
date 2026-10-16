#!/usr/bin/env node
// Phase 5's check against the running local site. For every WordPress post or
// page with approved comments, the counts by kind in the WXR must equal what
// its local page shows: the Likes, Boosts and Mentions counts, and the replies
// in the thread. Every row goes to _local/reports/reactions-check.tsv, and any
// difference makes the exit code non-zero.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { xmlText } from '../overlay/sources.mjs';

const { values: args } = parseArgs({ options: { base: { type: 'string', default: 'http://127.0.0.1:3018' } } });
const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '../..');
const WXR_FILE = join(ROOT, '_local/andrewshell039sweblog.WordPress.2026-10-08.xml');
const COMMENTS_DIR = join(ROOT, 'content/_data/comments');
const REPORT_FILE = join(ROOT, '_local/reports/reactions-check.tsv');

const GROUPS = ['likes', 'boosts', 'replies', 'mentions'];

/**
 * Where each WordPress comment type shows on the page. Geekity puts webmention
 * reposts among the fediverse boosts, and imports pingbacks and the bookmark
 * as webmention mentions.
 */
const GROUP_BY_TYPE = {
  like: 'likes',
  repost: 'boosts',
  comment: 'replies',
  mention: 'mentions',
  pingback: 'mentions',
  bookmark: 'mentions',
};

const posts = loadWxr(WXR_FILE);
const rows = [];
let failures = 0;

for (const post of posts) {
  const expected = Object.fromEntries(GROUPS.map((g) => [g, 0]));
  for (const comment of post.comments) {
    const group = GROUP_BY_TYPE[comment.type];
    if (group === undefined) throw new Error(`post ${post.id}: comment ${comment.id} has unmapped type ${comment.type}`);
    expected[group] += 1;
  }
  const page = await fetchPage(post.path);
  for (const group of GROUPS) {
    const wordpress = expected[group];
    const local = page.counts?.[group] ?? null;
    const types = post.comments.filter((c) => GROUP_BY_TYPE[c.type] === group).map((c) => c.type);
    let outcome = 'ok';
    let why = summarize(types);
    if (page.status !== 200) {
      outcome = 'fail';
      why = `page answered ${page.status}`;
    } else if (local !== wordpress) {
      outcome = 'fail';
      why = `differs; WordPress types: ${summarize(types)}`;
    }
    if (wordpress === 0 && local === 0 && outcome === 'ok') continue;
    if (outcome === 'fail') failures += 1;
    rows.push([post.id, post.path, group, wordpress, local ?? '', outcome, why]);
  }
}

// A comments file whose post has no approved WordPress comments would be a
// conversation WordPress never showed.
const withComments = new Set(posts.map((p) => p.path));
for (const file of readdirSync(COMMENTS_DIR).filter((f) => f.endsWith('.json'))) {
  const { post } = JSON.parse(readFileSync(join(COMMENTS_DIR, file), 'utf8'));
  if (!withComments.has(decode(post))) {
    failures += 1;
    rows.push(['', post, 'all', 0, '', 'fail', `${file} has no approved WordPress comments`]);
  }
}

mkdirSync(dirname(REPORT_FILE), { recursive: true });
const header = ['post_id', 'path', 'group', 'wordpress', 'local', 'outcome', 'why'];
writeFileSync(REPORT_FILE, [header, ...rows].map((r) => r.join('\t')).join('\n') + '\n');

const total = posts.reduce((n, p) => n + p.comments.length, 0);
const byOutcome = rows.reduce((m, r) => ({ ...m, [r[5]]: (m[r[5]] ?? 0) + 1 }), {});
console.log(`${posts.length} posts, ${total} approved WordPress comments; rows: ${JSON.stringify(byOutcome)}`);
for (const row of rows.filter((r) => r[5] !== 'ok')) console.log(row.join('\t'));
process.exit(failures === 0 ? 0 : 1);

/** Posts and pages with approved comments: `{ id, path, comments: [{ id, type }] }`. */
function loadWxr(path) {
  const xml = readFileSync(path, 'utf8');
  const field = (text, name) => {
    const match = text.match(new RegExp(`<${name}(?: [^>]*)?>([\\s\\S]*?)</${name}>`));
    return match === null ? '' : xmlText(match[1]);
  };
  const result = [];
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const comments = [...item.matchAll(/<wp:comment>([\s\S]*?)<\/wp:comment>/g)]
      .map(([, c]) => ({
        id: Number(field(c, 'wp:comment_id')),
        type: field(c, 'wp:comment_type') || 'comment',
        approved: field(c, 'wp:comment_approved'),
      }))
      .filter((c) => c.approved === '1');
    if (comments.length === 0) continue;
    result.push({ id: Number(field(item, 'wp:post_id')), path: decode(new URL(field(item, 'link')).pathname), comments });
  }
  return result;
}

/** The page's counts by group, read from the default theme's conversation markup. */
async function fetchPage(path) {
  const response = await fetch(new URL(encodeURI(path), args.base), { redirect: 'manual' });
  if (response.status !== 200) return { status: response.status };
  const html = await response.text();
  const reaction = (kind) => {
    const match = html.match(new RegExp(`class="reaction-group ${kind}">\\s*<h2 class="reaction-title">[^<]*<span class="reaction-count">(\\d+)</span>`));
    return match === null ? 0 : Number(match[1]);
  };
  const replies = [...html.matchAll(/<li id="comment-[0-9a-f]+" class="comment /g)].length;
  const title = html.match(/<h2 class="comments-title">\s*(One|\d+) repl/);
  if (title !== null && (title[1] === 'One' ? 1 : Number(title[1])) !== replies) {
    throw new Error(`${path}: thread title says ${title[1]} replies but ${replies} are printed`);
  }
  return { status: 200, counts: { likes: reaction('p-like'), boosts: reaction('p-repost'), replies, mentions: reaction('p-mention') } };
}

function decode(path) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function summarize(types) {
  const counts = types.reduce((m, t) => ({ ...m, [t]: (m[t] ?? 0) + 1 }), {});
  return Object.entries(counts).map(([t, n]) => `${n} ${t}`).join(', ') || 'none';
}
