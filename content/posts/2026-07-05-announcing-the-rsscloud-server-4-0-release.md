---
date: '2026-07-05T14:26:09Z'
updated: '2026-07-05T14:37:34Z'
permalink: /2026/07/announcing-the-rsscloud-server-4-0-release/
categories:
  - rssCloud
author: andrew
activitypub:
  id: https://andrewshell.org/?p=644
  published: '2026-07-05T14:26:09Z'
migrated: true
---

Last night, I finally released the 4.0 rewrite of the [rssCloud Server](https://rpc.rsscloud.io/).

I'm very paranoid about breakage, so technically there was a version 3.0 that came out in May, but it was a necessary step to shore up the old codebase before the big rewrite.

The big changes have been reorganizing [the repo](https://github.com/rsscloud/rsscloud) into a [pnpm monorepo](https://pnpm.io/workspaces) and extracting packages for reuse in other projects. The packages are being rewritten in TypeScript and export both ESM and CJS modules. So far, I haven't published the packages to npm, but that will be coming soon.

I was inspired by the [rssCloud plugin for WordPress](https://wordpress.org/plugins/rsscloud/) in that it exposed the subscriber side of the protocol, but doesn't expose a ping endpoint because that half is handled internally. My hope is to allow any Node apps that produce RSS to easily add support without relying on an external server. That's ultimately the best case for the future of the protocol and the decentralized web. I don't want my server to become a silo.

Expect to hear more this week as I write about some new features and ecosystem improvements.
