/**
 * Markdown body rewrites. Each one touches only what lies outside code, so a
 * URL or a `{% %}` quoted in a code sample stays exactly as written.
 */

const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|(?![\s\S]))/gm;
const PRE = /<pre\b[\s\S]*?<\/pre>/gi;
const INLINE_CODE = /(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g;

/** Applies `rewrite` to the prose between code blocks and code spans. */
export function mapOutsideCode(source, rewrite) {
  return splitBy(source, [FENCE, PRE], (prose) => splitBy(prose, [INLINE_CODE], rewrite));
}

function splitBy(source, patterns, rewrite) {
  const spans = [];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) spans.push([match.index, match.index + match[0].length]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  let out = '';
  let at = 0;
  for (const [start, end] of spans) {
    if (start < at) continue;
    out += rewrite(source.slice(at, start)) + source.slice(start, end);
    at = end;
  }
  return out + rewrite(source.slice(at));
}

/** Applies `rewrite` to each fenced code block, fences included. */
export function mapFences(source, rewrite) {
  return source.replace(FENCE, rewrite);
}

/** Text outside code, for checks that must not trip on quoted samples. */
export function textOutsideCode(source) {
  let text = '';
  mapOutsideCode(source, (prose) => {
    text += `${prose}\n`;
    return prose;
  });
  return text;
}

/**
 * Rewrites every link destination: markdown inline links and images,
 * reference definitions, and HTML href and src attributes. `resolve` returns
 * the new URL, or undefined to leave it alone.
 */
export function rewriteLinks(source, resolve) {
  return mapOutsideCode(source, (prose) =>
    prose
      .replace(/(\]\(\s*)(<?)([^\s)>]+)/g, (all, open, angle, url) => `${open}${angle}${resolve(url) ?? url}`)
      .replace(/^( {0,3}\[[^\]\n]+\]:[ \t]*)(<?)(\S+?)(?=>?(?:\s|$))/gm, (all, open, angle, url) => `${open}${angle}${resolve(url) ?? url}`)
      .replace(/(\s(?:href|src)=)(["'])(.*?)\2/gi, (all, attr, quote, url) => `${attr}${quote}${resolve(url) ?? url}${quote}`),
  );
}

/** `https://andrewshell.org/x` and `http://andrewshell.org/x` → `/x`. */
export function siteRelative(url) {
  const match = url.match(/^https?:\/\/andrewshell\.org(\/[^\s]*)?$/i);
  if (match === null) return undefined;
  return match[1] ?? '/';
}

/** Any link to the site itself, made root-relative. */
export function relativizeSiteLinks(source) {
  return rewriteLinks(source, siteRelative);
}
