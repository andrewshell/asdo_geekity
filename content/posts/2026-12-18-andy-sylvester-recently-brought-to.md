---
date: '2026-12-18T13:08:59.869Z'
updated: '2026-12-18T15:56:46.965Z'
permalink: /2026/12/andy-sylvester-recently-brought-to/
draft: true
author: andrew
---

Andy Sylvester recently brought to my attention via his post [Concerning public display of RSS feed lists](https://andysylvester.com/2026/12/09/concerning-public-display-of-rss-feed-lists/) a rabbit hole leading to a thread on 32-Bit Cafe where people were having a [lively discussion](https://discourse.32bit.cafe/t/has-anyone-else-been-welcomed-to-discover/5582) about the legal vs. moral issues around including someone's RSS feed in a public aggregator without permission. In this instance, it's specifically about [Discover](https://discover.brine.dev/), which to me seems like a pretty sweet site.

For context, my personal philosophy is to make my writing as easily accessible to anyone (bot or human) that wants it.

## Making My Site Consumable

I have gone out of my way to make my content available as HTML with appropriate [microformats](https://microformats.org/wiki/microformats2). As well as [Markdown](https://andrewshell.org/index.md) and [Gemini Protocol](gemini://andrewshell.org/). I have [JSON-LD schemas](https://schema.org/) published and have my license (CC BY-SA 4.0) on every page in human- and machine-readable formats.

My site is also an ActivityPub server, so you can follow it as @andrew@andrewshell.org on Mastodon or other AP-compatible sites.

I have [robots.txt](https://andrewshell.org/robots.txt) and [llms.txt](https://andrewshell.org/llms.txt) files and an [XML sitemap](https://andrewshell.org/sitemap.xml) to make it very easy for crawlers to find all of my content.

I try my best to adhere to accessibility standards ([WCAG 2.2 AA](https://accessibility.build/guides/wcag-2-2-aa-requirements), with AAA text contrast) for people reading my site.

I have submitted my site to be included in [Fediring](https://fediring.net/) and the [IndieWeb Webring](https://xn--sr8hvo.ws/). Any chance I get to submit my site to a new aggregator, I jump at the opportunity. Anyone running an aggregator is free to grab my feed without permission.

Speaking of feeds, I offer [RSS 2.0](https://andrewshell.org/feed/), [Atom](https://andrewshell.org/feed/atom/), and [JSON](https://andrewshell.org/feed/json/) feeds that are discoverable from link tags in my HTML head and in the frontmatter on my Markdown documents.

In my RSS 2.0 feed, I include the full text as both HTML (`content:encoded`) and Markdown (`source:markdown`).

I believe this is what the spirit of the web is. I want people to read my writing, and I want LLMs to be trained on my thoughts and opinions.

## Why Not

I read through the thread, and I think I understand the argument against the Discover aggregator.

The first thing that I feel makes this more of an open-and-shut case against the aggregators is AetherAnne's quoting of a court ruling that providing a feed to make it easier for people to read your content doesn't grant permission for you to republish the content on another website.

> "we have a case here of a court deciding that the existence of an RSS feed in and of itself does not grant implied consent for the reuse of feed content on another website." — AetherAnne, [#93](https://discourse.32bit.cafe/t/has-anyone-else-been-welcomed-to-discover/5582/93)

There are then a number of other arguments that sort of bleed together and make things a little fuzzy.

For instance, there is the sentiment that reposting the full content, even with attribution, is different than just linking to someone's post.

> "Embedding someone elses full post in another website sounds wrong on the surface of it. Syndication without permission." — tdem, [#22](https://discourse.32bit.cafe/t/has-anyone-else-been-welcomed-to-discover/5582/22)

But there also seem to be a lot of people who don't want AI bots to find their sites in the first place.

> "It is irrelevant that AI can scrape HTML; the website has to be discovered first." — AetherAnne, [#33](https://discourse.32bit.cafe/t/has-anyone-else-been-welcomed-to-discover/5582/33)

Sadly, one solution people kept bringing up was simply removing RSS from their websites. This is the reason Reddit claims to be removing their RSS feeds.

> "RSS is, and always has been, an optional feature." — AetherAnne, [#31](https://discourse.32bit.cafe/t/has-anyone-else-been-welcomed-to-discover/5582/31)

Brennan, who I enjoy reading (even when I disagree), made suggested making things harder to find and read (adding friction) is a good thing:

> "The slowness and difficulty and having to take detours—that is what makes the independent web the human web." — brennan, [#35](https://discourse.32bit.cafe/t/has-anyone-else-been-welcomed-to-discover/5582/35)
