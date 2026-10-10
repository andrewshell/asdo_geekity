#!/usr/bin/env node
// Applies this site's deviations from the WordPress import (D1, D2, D5 and the
// small page edits) on top of `geekity import wordpress`. Rerunnable: a second
// run writes nothing.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { createAssets } from './assets.mjs';
import { buildPlan } from './plan.mjs';
import { loadContent, loadSources } from './sources.mjs';
import { validate } from './validate.mjs';

const here = dirname(new URL(import.meta.url).pathname);
const { values: args } = parseArgs({
  options: {
    local: { type: 'string', default: resolve(here, '../../_local') },
    eleventy: { type: 'string', default: resolve(process.env.HOME ?? '', 'code/personal/blog-asdo-11ty') },
    content: { type: 'string', default: resolve(here, '../../content') },
    check: { type: 'boolean', default: false },
  },
});

const sources = loadSources({
  local: args.local,
  eleventy: args.eleventy,
  overrides: join(here, 'overrides.json'),
});
const content = loadContent(args.content);
const uploadsDir = join(args.content, 'uploads');
const assets = createAssets({
  uploadsDir,
  existing: listUploads(uploadsDir),
  fallbacks: [join(args.eleventy, 'public/uploads'), join(args.local, 'snapshot/wp-content/uploads')],
});
const plan = buildPlan(sources, content, assets);

const finalDocs = new Map([...content.files].map(([path, text]) => [path, { path, text, swapped: false }]));
for (const write of plan.writes.filter((write) => write.path.endsWith('.md'))) {
  const changed = content.files.get(write.path) !== write.text;
  finalDocs.set(write.path, { path: write.path, text: write.text, swapped: changed || write.swapped });
}
const uploads = new Set([...assets.existing, ...assets.copies.keys()]);
const failures = [...plan.failures, ...validate([...finalDocs.values()], uploads)];
if (failures.length > 0) {
  console.error(`overlay: ${failures.length} problem(s), nothing written`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}

for (const doc of plan.unmatched) console.log(`overlay: 11ty ${doc} matches no imported item and is not a D1 draft`);

const outputs = [
  ...plan.writes.map((write) => ({ path: join(args.content, write.path), bytes: write.text })),
  ...[...assets.copies].map(([path, source]) => ({ path: join(uploadsDir, path), source })),
  { path: join(args.local, 'reports/overlay.tsv'), bytes: tsv(['path', 'wp_id', 'origin', 'body_source', 'match', 'notes'], plan.rows) },
];
let written = 0;
for (const output of outputs) {
  // Copies only ever target missing files, so they always count as writes.
  if (output.bytes !== undefined && existsSync(output.path) && readFileSync(output.path).equals(Buffer.from(output.bytes))) continue;
  written += 1;
  if (args.check) console.log(`would write ${relative(process.cwd(), output.path)}`);
  else {
    mkdirSync(dirname(output.path), { recursive: true });
    if (output.source !== undefined) copyFileSync(output.source, output.path);
    else writeFileSync(output.path, output.bytes);
  }
}
console.log(`overlay: ${written} file(s) ${args.check ? 'to write' : 'written'}, ${outputs.length - written} unchanged`);
if (args.check && written > 0) process.exit(2);

function tsv(header, rows) {
  return [header, ...rows].map((row) => row.map((cell) => cell.replace(/[\t\n]/g, ' ')).join('\t')).join('\n') + '\n';
}

function listUploads(root) {
  const files = new Set();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else files.add(relative(root, path));
    }
  };
  if (existsSync(root)) walk(root);
  return files;
}
