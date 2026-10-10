#!/usr/bin/env python3
"""Record every URL andrewshell.org answers today, as the phase 7 parity baseline.

Usage: capture-urls.py <export.xml> <blog-redirects.caddy> <out.tsv> [origin]

Sources: the Jetpack sitemaps, every published post and page in the WXR (its
link, /?p=ID, and /?page_id=ID for pages), the term and author archives, the
feeds, a few well-known paths, and every `redir` line in the blog.andrewshell.org
Caddy file. Each URL is fetched once without following redirects; the TSV
records status, Location and Content-Type, plus every source that named it.
Rerunnable: rerun at cutover against the then-current export and Caddy file.
"""

import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

NS = {
    'wp': 'http://wordpress.org/export/1.2/',
    'sm': 'http://www.sitemaps.org/schemas/sitemap/0.9',
    'image': 'http://www.google.com/schemas/sitemap-image/1.1',
}
UA = 'asdo-geekity-baseline/1 (+https://andrewshell.org/)'
FEEDS = ['/feed/', '/feed/atom/', '/feed/rdf/', '/feed/rss/', '/comments/feed/']
FIXED = ['/', '/robots.txt', '/sitemap.xml', '/news-sitemap.xml', '/wp-sitemap.xml',
         '/?author=2', '/author/andrew/', '/?s=rss', '/search/?keywords=rss',
         '/.well-known/webfinger?resource=acct:andrew@andrewshell.org',
         '/.well-known/nodeinfo', '/wp-json/', '/xmlrpc.php', '/this-path-does-not-exist/']


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


opener = urllib.request.build_opener(NoRedirect)


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    try:
        with opener.open(req, timeout=30) as r:
            return r.status, r.headers.get('Location', ''), r.headers.get('Content-Type', ''), r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get('Location', ''), e.headers.get('Content-Type', ''), b''
    except Exception as e:  # network error: record it, don't abort the run
        return 0, '', f'error: {e}', b''


def sitemap_urls(origin, add):
    status, _, _, body = fetch(origin + '/sitemap.xml')
    if status != 200:
        sys.exit(f'sitemap index answered {status}')
    for loc in ET.fromstring(body).iterfind('sm:sitemap/sm:loc', NS):
        child = loc.text.strip()
        add(child, 'sitemap-index')
        s, _, _, b = fetch(child)
        kind = 'image-sitemap' if 'image-sitemap' in child else 'sitemap'
        for url in ET.fromstring(b).iterfind('sm:url', NS):
            add(url.find('sm:loc', NS).text.strip(), kind)
            for img in url.iterfind('image:image/image:loc', NS):
                add(img.text.strip(), 'image-sitemap-image')


def wxr_urls(path, origin, add):
    root = ET.parse(path).getroot()
    channel = root.find('channel')
    for item in channel.iterfind('item'):
        kind = item.findtext('wp:post_type', namespaces=NS)
        status = item.findtext('wp:status', namespaces=NS)
        if kind not in ('post', 'page') or status != 'publish':
            continue
        pid = item.findtext('wp:post_id', namespaces=NS)
        add(item.findtext('link').strip(), f'wxr-{kind}')
        add(f'{origin}/?p={pid}', f'wxr-{kind}-p')
        if kind == 'page':
            add(f'{origin}/?page_id={pid}', 'wxr-page-page_id')
    for tax, base in (('wp:category', 'category'), ('wp:tag', 'tag')):
        nicename = 'wp:category_nicename' if tax == 'wp:category' else 'wp:tag_slug'
        for term in channel.iterfind(tax, NS):
            slug = term.findtext(nicename, namespaces=NS)
            add(f'{origin}/{base}/{slug}/', f'wxr-{base}')
            add(f'{origin}/{base}/{slug}/feed/', f'wxr-{base}-feed')


def caddy_urls(path, origin, add):
    for line in open(path, encoding='utf-8'):
        m = re.match(r'\s*redir\s+(\S+)\s+(\S+)', line)
        if not m or m.group(1) == '*':
            continue
        source, target = m.groups()
        add(origin + source, 'caddy-from')
        add(target.replace('{uri}', ''), 'caddy-to')


def main():
    if len(sys.argv) not in (4, 5):
        sys.exit(__doc__)
    wxr, caddy, out = sys.argv[1:4]
    origin = (sys.argv[4] if len(sys.argv) == 5 else 'https://andrewshell.org').rstrip('/')

    sources = defaultdict(set)

    def add(url, source):
        sources[url].add(source)

    sitemap_urls(origin, add)
    wxr_urls(wxr, origin, add)
    caddy_urls(caddy, origin, add)
    for path in FEEDS + FIXED:
        add(origin + path, 'fixed')

    urls = sorted(sources)
    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(fetch, urls))

    with open(out, 'w', encoding='utf-8') as f:
        f.write('url\tstatus\tlocation\tcontent_type\tsources\n')
        for url, (status, location, ctype, _) in zip(urls, results):
            f.write(f'{url}\t{status}\t{location}\t{ctype}\t{",".join(sorted(sources[url]))}\n')

    counts = defaultdict(int)
    for status, *_ in results:
        counts[status] += 1
    print(f'{len(urls)} urls: ' + ', '.join(f'{k}={v}' for k, v in sorted(counts.items())))


if __name__ == '__main__':
    main()
