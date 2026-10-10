---
date: '2026-08-03T19:24:54Z'
updated: '2026-08-03T19:24:55Z'
permalink: /2026/08/enhancing-freshrss-with-rsscloud-support/
tags:
  - freshrss
  - rss
categories:
  - rssCloud
author: andrew
activitypub:
  id: https://andrewshell.org/?p=776
  published: '2026-08-03T19:24:54Z'
migrated: true
---

I've been using [FreshRSS](https://www.freshrss.org/) for a while as a backend for [NetNewsWire](https://netnewswire.com/) and decided to finally create an [extension to add rssCloud](https://github.com/rsscloud/xExtension-RssCloud) support.

This not only does what you'd expect: subscribe to feeds that support rssCloud \<cloud> elements. But it also supports subscribing via HTTPS when port 443 or the protocol "https-post" are specified. It even looks for the latest and greatest \<source:cloud> element from [Dave Winer's source namespace](https://source.scripting.com/).

But wait, there's more!

Since FreshRSS supports subscribing to an OPML file, I'll even look for a \<source:cloud> element on OPML files and subscribe for real-time updates. This is super handy if you want to subscribe to the OPML feed for the super cool [I ♥ RSS](https://iheartrss.com/) directory!
