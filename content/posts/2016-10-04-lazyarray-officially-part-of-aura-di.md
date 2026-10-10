---
title: LazyArray Officially Part of Aura.Di
date: '2016-10-04T14:57:14Z'
updated: '2026-03-22T15:00:38Z'
permalink: /2016/10/lazyarray-officially-part-of-aura-di/
redirect_from:
  - /2026/03/lazyarray-officially-part-of-aura-di/
categories:
  - General
author: andrew
activitypub:
  id: https://andrewshell.org/?p=307
  published: '2016-10-04T14:57:14Z'
migrated: true
---

In my prior posts about integrating [Symfony Forms with Radar](/2016/09/symfony-forms-and-radar-part-1/), I created a helper class called LazyArray.

It was designed so I could pass an array of lazily instantiated objects into a setter like Twigs `setExtensions` method.

Paul liked my implementation and asked me to submit a PR.

Today it was merged and included in [Aura.Di 3.2.0](https://github.com/auraphp/Aura.Di/releases/tag/3.2.0) which makes me very excited.
