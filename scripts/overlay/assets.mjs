import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The files under content/uploads, and the ones the overlay will copy there.
 * A copy never replaces a file with different bytes, and a file whose bytes
 * are already under content/uploads is pointed at rather than copied.
 * @param {{ uploadsDir: string, existing: Set<string>, fallbacks: string[] }} options
 *   fallbacks are folders laid out like uploads, searched in order for a missing file
 */
export function createAssets({ uploadsDir, existing, fallbacks }) {
  /** @type {Map<string, string>} upload path → source file */
  const copies = new Map();
  const failures = [];

  const has = (path) => existing.has(path) || copies.has(path);
  const sameBytes = (a, b) => statSync(a).size === statSync(b).size && readFileSync(a).equals(readFileSync(b));

  // Only files on disk when the run starts count as duplicates, never this
  // run's copies, so a rerun and a rebuild from the import resolve alike.
  const sorted = [...existing].sort();
  const duplicateOf = (source) => sorted.find((path) => sameBytes(join(uploadsDir, path), source));

  /**
   * Where the bytes of `source` belong when they'd go to `path`: `path` if it
   * already holds them, else an existing file with the same bytes, else `path`.
   * Pure, so the D2 comparison can ask before anything is placed.
   */
  function locate(source, path) {
    if (existing.has(path) && sameBytes(join(uploadsDir, path), source)) return path;
    return duplicateOf(source) ?? path;
  }

  /** Puts `source` at `path`, or points at the existing file with its bytes. */
  function place(source, path) {
    const located = locate(source, path);
    if (located === path) {
      const target = copies.get(path) ?? (existing.has(path) ? join(uploadsDir, path) : undefined);
      if (target === undefined) copies.set(path, source);
      else if (target !== source && !sameBytes(target, source)) failures.push(`${source} and ${target} both want /uploads/${path}`);
    }
    return `/uploads/${located}`;
  }

  const fallbackFor = (path) => fallbacks.map((dir) => join(dir, path)).find((file) => existsSync(file));

  /** The upload a referenced path ends up as once its fallback copy is deduped. Pure. */
  function resolve(path) {
    if (existing.has(path)) return path;
    const source = fallbackFor(path);
    return source === undefined ? path : locate(source, path);
  }

  /** Copies a missing upload from the first fallback that has it. */
  function ensure(path) {
    if (has(path)) return;
    const source = fallbackFor(path);
    if (source !== undefined) copies.set(path, source);
  }

  /** Bytes of an upload, existing or about to be copied. */
  function size(path) {
    const file = copies.get(path) ?? join(uploadsDir, path);
    return existsSync(file) ? statSync(file).size : undefined;
  }

  return { existing, locate, place, resolve, ensure, size, copies, failures };
}
