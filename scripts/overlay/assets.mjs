import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The files under content/uploads, and the ones the overlay will copy there.
 * A copy never replaces a file with different bytes.
 * @param {{ uploadsDir: string, existing: Set<string>, fallbacks: string[] }} options
 *   fallbacks are folders laid out like uploads, searched in order for a missing file
 */
export function createAssets({ uploadsDir, existing, fallbacks }) {
  /** @type {Map<string, string>} upload path → source file */
  const copies = new Map();
  const failures = [];

  const has = (path) => existing.has(path) || copies.has(path);

  function place(source, path) {
    const target = copies.get(path) ?? (existing.has(path) ? join(uploadsDir, path) : undefined);
    if (target === undefined) copies.set(path, source);
    else if (target !== source && !readFileSync(target).equals(readFileSync(source))) {
      failures.push(`${source} and ${target} both want /uploads/${path}`);
    }
    return `/uploads/${path}`;
  }

  /** Copies a missing upload from the first fallback that has it. */
  function ensure(path) {
    if (has(path)) return;
    const source = fallbacks.map((dir) => join(dir, path)).find((file) => existsSync(file));
    if (source !== undefined) copies.set(path, source);
  }

  /** Bytes of an upload, existing or about to be copied. */
  function size(path) {
    const file = copies.get(path) ?? join(uploadsDir, path);
    return existsSync(file) ? statSync(file).size : undefined;
  }

  return { existing, has, place, ensure, size, copies, failures };
}
