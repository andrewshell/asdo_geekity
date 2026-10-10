---
title: Adding a Blogroll to the Homepage
date: '2024-10-05T02:52:48Z'
updated: '2026-03-22T15:56:32Z'
permalink: /2024/10/added-blogroll/
categories:
  - General
draft: true
author: andrew
guid: https://blog.andrewshell.org/essays/added-blogroll/
migrated: true
---

Dave Winer has been working on something interesting. He's [modernized the blogroll](https://blogroll.social/) from the early days of blogging by combining it with an RSS aggregator. This lets you interact with the blogroll and see what posts have been published recently.

<!--more-->

Today, I finally had the time and mental energy to investigate and implement one.

You'll immediately see that mine looks similar but different from [Dave's](http://scripting.com/). That's because we have different tech stacks, and I wanted to use something other than jQuery. My homepage was also not designed for a sidebar.

<figure>
<p><img width="100%" src="/uploads/2024/10/blogroll.png" alt="Side-by-side comparison of my blogroll and Dave's"></p>
<figcaption>Side-by-side comparison of my blogroll and Dave's</figcaption>
</figure>

However, our blogrolls are both powered by the very capable [FeedLand aggregator](https://feedland.com/).

For my blogroll, I decided to build it as a [Web Component](https://developer.mozilla.org/en-US/docs/Web/API/Web_components) with no dependencies. You can take a look at [the blogroll source on GitHub](https://github.com/andrewshell/blog-asdo-11ty/blob/master/public/js/blog-roll.js).
