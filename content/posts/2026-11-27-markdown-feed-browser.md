---
title: Markdown Feed Browser
date: '2026-11-27T16:14:53.901Z'
updated: '2026-11-27T18:43:14.429Z'
permalink: /2026/11/markdown-feed-browser/
tags:
  - indieweb
  - indienews
author: andrew
activitypub:
  published: '2026-11-27T16:14:53.901Z'
syndication:
  - https://news.indieweb.org/en/andrewshell.org/2026/11/markdown-feed-browser/
---

I recently added a little feature to my [Markdown Browser](https://md.geekity.com/) to render RSS feeds that support the `<source:markdown>` elements.

If you navigate to my [RSS feed in mdbrowser](https://md.geekity.com/?url=https%3A%2F%2Fandrewshell.org%2Ffeed%2F), you'll see the markdown bodies rendered in the feed.

Obviously, this isn't a full aggregator or anything, but I thought it was a nice feature to add.

Since we can't support `<link rel="alternate" ...>` in markdown files, I added a [feeds array](https://andrewshell.org/index.md) in page/post headers so we can advertise our feeds to the markdown browser.

This might change depending on what people standardize to in the [Web of Markdown](https://github.com/scripting/bonBon/blob/main/docs/charter.md).
