---
title: LazyArray Officially Part of Aura.Di
date: '2016-10-04T18:37:55Z'
permalink: /2016/10/lazyarray-officially-part-of-auradi/
draft: true
author: andrew
guid: https://blog.andrewshell.org/essays/lazyarray-officially-part-of-auradi/
migrated: true
---

In my prior posts about integrating [Symfony Forms with Radar](/essays/symfony-forms-radar/), I created a helper class called [LazyArray](https://github.com/futureproofphp/symfony-forms-radar/blob/1.x/src/LazyArray.php).

It was designed so I could pass an array of lazily instantiated objects into a setter like Twigs `setExtensions` method.

Paul liked my implementation and asked me to submit a PR.

Today it was merged and included in [Aura.Di 3.2.0](https://github.com/auraphp/Aura.Di/releases/tag/3.2.0) which makes me very excited.
