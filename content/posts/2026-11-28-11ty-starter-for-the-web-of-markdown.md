---
title: 11ty Starter for the Web of Markdown
date: '2026-11-28T20:29:55.506Z'
updated: '2026-11-28T20:46:43.065Z'
permalink: /2026/11/11ty-starter-for-the-web-of-markdown/
author: andrew
activitypub:
  published: '2026-11-28T20:29:55.506Z'
---

My favorite static site generator is [11ty](https://www.11ty.dev/), so today I decided to create a starter that supports the Web of Markdown.

[About - Markdown Web Starter](https://11ty-mdweb-demo.netlify.app/about/)

The key thing I wanted to test out with this is whether Dave Winer's BonBon, given an HTML page with a `<link rel="alternate" type="text/markdown" href="...">`, would pick it up and show the correct Markdown page. I'm glad to report it does.

My recommendation right now is that, if you want to support the Web of Markdown as well as possible, you publish HTML and Markdown versions linked in this way. That way, most people who haven't been clued in to the Web of Markdown can still read your site, and if you write about how to read the Markdown, we'll find a convert.
