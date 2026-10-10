#!/usr/bin/env node
// Phase 2 checks on content/ after the import and the overlay. Exits non-zero
// when one fails.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { parseDocument } from './document.mjs';
import { textOutsideCode } from './rewrite.mjs';
import { loadSources } from './sources.mjs';
import { uploadReferences } from './validate.mjs';

const here = dirname(new URL(import.meta.url).pathname);
const { values: args } = parseArgs({
  options: {
    local: { type: 'string', default: resolve(here, '../../_local') },
    eleventy: { type: 'string', default: resolve(process.env.HOME ?? '', 'code/personal/blog-asdo-11ty') },
    content: { type: 'string', default: resolve(here, '../../content') },
  },
});

const read = (dir) =>
  readdirSync(join(args.content, dir))
    .filter((name) => name.endsWith('.md'))
    .map((name) => ({ path: `${dir}/${name}`, ...parseDocument(readFileSync(join(args.content, dir, name), 'utf8'), name) }));
const posts = read('posts');
const pages = read('pages');
const all = [...posts, ...pages];
const uploads = new Set();
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) walk(join(dir, entry.name));
    else uploads.add(relative(join(args.content, 'uploads'), join(dir, entry.name)));
  }
};
walk(join(args.content, 'uploads'));

const sources = loadSources({ local: args.local, eleventy: args.eleventy, overrides: join(here, 'overrides.json') });
const imported = new Set(sources.pathById.values());
const d1 = posts.filter((doc) => !imported.has(doc.path));
const d1Targets = d1.filter((doc) => {
  const slug = String(doc.front.guid).match(/\/essays\/([^/]+)\/$/)?.[1];
  return sources.caddy.get(`/essays/${slug}/`) === doc.front.permalink;
});
const drafts = all.filter((doc) => doc.front.draft === true);
const missing = all.flatMap((doc) => uploadReferences(doc).filter((ref) => !uploads.has(ref)).map((ref) => `${doc.path} → ${ref}`));
const tokens = all.filter((doc) => doc.body.includes('class="token'));
const shortcodes = all.filter((doc) => /\{%|%\}/.test(textOutsideCode(doc.body)));
const general = posts.filter((doc) => Array.isArray(doc.front.categories) && doc.front.categories.includes('General'));

const checks = [
  ['post files', posts.length, 220],
  ['page files', pages.length, 18],
  ['D1 drafts', d1.length, 59],
  ['D1 permalinks equal to their Caddy target', d1Targets.length, 59],
  ['D1 drafts with migrated: true', d1.filter((doc) => doc.front.migrated === true && doc.front.draft === true).length, 59],
  ['D1 drafts with activitypub', d1.filter((doc) => doc.front.activitypub !== undefined).length, 0],
  ['drafts', drafts.length, 63],
  ['unresolved /uploads/ references', missing.length, 0],
  ['bodies with class="token', tokens.length, 0],
  ['bodies with {% %} outside code', shortcodes.length, 0],
  ['posts still in General', general.length, 0],
];
let failed = false;
for (const [name, actual, expected] of checks) {
  const ok = actual === expected;
  failed ||= !ok;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${actual}${ok ? '' : ` (expected ${expected})`}`);
}
const nonD1Drafts = drafts.filter((doc) => !d1.includes(doc)).map((doc) => doc.path);
console.log(`drafts besides D1: ${nonD1Drafts.join(', ')}`);
for (const line of missing) console.log(`  missing upload: ${line}`);
process.exit(failed ? 1 : 0);
