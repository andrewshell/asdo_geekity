---
title: Working on the RSS Cloud WordPress Plugin
date: '2026-04-08T22:47:19Z'
updated: '2026-05-17T17:25:38Z'
permalink: /2026/04/working-on-the-rss-cloud-wordpress-plugin/
categories:
  - rssCloud
  - WordPress
author: andrew
activitypub:
  id: https://andrewshell.org/?p=417
  published: '2026-04-08T22:47:19Z'
migrated: true
---

I've been continuing to work on the modern testing infrastructure so I can make sure the RSS Cloud plugin for WordPress is up to date.

The maintainer rightfully wants to keep it as simple as possible, so I want to respect his wishes.

The default settings for PHPCS (linting) for WordPress Coding Standards would change almost every line in the plugin. So I've been putting in effort to make sure I'm not just formatting things for the sake of formatting.

Instead, I'm trying to make sure that any change made is only because I was able to create a failing test that shows there was a bug. Unfortunately, sometimes I still introduce a bug. Although I haven't sent anything to the maintainer yet, this is still part of my testing process.

One of the recommendations from the various linters and plugin checkers was to use `wp_safe_remote_get/post` for various bits of functionality in the plugin. Well... turns out it doesn't like URLs with non-standard ports, or localhost when I'm testing locally.

I had manually updated this blog with my plugin, and when I posted this morning, I noticed FeedLand wasn't picking up my post right away, so I figured something was broken.

This is just proof that I'm taking this work very seriously. Even though the plugin directory on WordPress.org shows there aren't many people using the plugin, it's actually installed on WordPress.com, so that's a very large surface area, and I want to make sure it's as close to perfect as I can get it.
