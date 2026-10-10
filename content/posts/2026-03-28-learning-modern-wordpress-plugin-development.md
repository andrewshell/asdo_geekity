---
title: Learning Modern WordPress Plugin Development
date: '2026-03-28T19:03:51Z'
updated: '2026-05-17T17:23:22Z'
permalink: /2026/03/learning-modern-wordpress-plugin-development/
categories:
  - WordPress
author: andrew
activitypub:
  id: https://andrewshell.org/?p=378
  published: '2026-03-28T19:03:51Z'
migrated: true
---

I've been out of the WordPress plugin game for a while now. I closed my [Nofollow Links](https://andrewshell.org/2011/03/nofollow-links/) plugin back in 2021 and haven't kept up since then.

However, now I'm running WordPress again and looking to get back up to speed.

Since I built and maintain the [RssCloud Server](https://andrewshell.org/notes/rsscloud-server/) and wanted to make sure my blog supports RssCloud, I installed the [RSS Cloud plugin](https://wordpress.org/plugins/rsscloud/), which seems to work, despite not having been updated since December, 2022.

I decided to put a [copy of the plugin](https://github.com/rsscloud/rsscloud-wp-plugin) on GitHub so I can work on it and share it with the plugin maintainer. Boy, plugin development has changed a lot since 2021.

It took a lot of effort to pull together a coherent view of all the new tooling, so I wanted to jot it all down here, not only for myself, but also for anyone else interested in plugin development. Once I have my head wrapped around it, I'll start trying to see if I can contribute changes to the official documentation to bring it up to date.

## Plugin Integration Tests and WP-CLI Scaffolding

I started reading the [Plugin Integration Tests](https://make.wordpress.org/cli/handbook/how-to/plugin-unit-tests/) documentation in the [WP-CLI Handbook](https://make.wordpress.org/cli/handbook/). Despite saying it was updated on July 1, 2025, it has signs of being out of date. For instance, it talks about Travis CI, but the default CI included by `wp scaffold plugin-tests my-plugin` is CircleCI. Travis CI no longer seems to be available.

This page also directs you to look at [sample-plugin](https://github.com/wp-cli/sample-plugin), which hasn't been updated in 9 years and isn't what WP-CLI generates. Those files are defined in [scaffold-command/templates](https://github.com/wp-cli/scaffold-command/tree/main/templates).

Since I'll be hosting this plugin on GitHub, I needed to run `wp scaffold plugin-tests rsscloud --ci=github` to generate the correct files for [GitHub Actions](https://docs.github.com/en/actions).

## Testing With Different Versions

Initially, I was going to configure Docker so I could run the plugin in different versions of WordPress and PHP. I already have [WordPress Studio](https://developer.wordpress.com/studio/) to run a local copy of WordPress on my Mac mini, but I discovered that for development it's easier to use [wp-env](https://developer.wordpress.org/block-editor/reference-guides/packages/packages-env/#latest-development-wordpress-current-directory-as-a-plugin), which is a command-line tool that spins up Docker environments.

I was struggling to figure out how to use `wp-env` with the flow from the previous documentation. I couldn't run any of the scripts locally (needs Apache and MySQL installed locally), and running `wp-env cli phpunit` wasn't working either.

What connected the dots for me was looking at the source for the [Gutenberg plugin](https://github.com/WordPress/gutenberg/tree/trunk).

Now, Gutenberg is a massively complex plugin, and its tooling seems overkill for the RSS Cloud plugin. But I was able to start pulling pieces over. In particular, I needed to set up `package.json` and `composer.json` files with appropriate scripts. I won't replicate them all here, but this is a taste of what needed to be added:

```json
"scripts": {
    "test:unit:php:setup": "wp-env --config .wp-env.test.json start",
    "test:unit:php:base": "wp-env --config .wp-env.test.json run --env-cwd='wp-content/plugins/rsscloud' wordpress vendor/bin/phpunit -c phpunit.xml.dist --verbose",
    "test:unit:php": "npm-run-all test:unit:php:setup test:unit:php:base"
}
```

As you can see, they use `wp-env` along with a custom `.wp-env-test.json` file, and it specifies the `--env-cwd` to point at the plugin directory.

Now, in my terminal, I can just call `npm run test:unit:php` and have it work properly in the test environment.

I also found I can update `.wp-env.test.json` to specify the specific version of WordPress and PHP I want to use. This will make it very easy to run tests in various environments.

## Missing Subversion

After getting this all working locally, I created a few simple tests and created a pull request on my repo. This should trigger the GitHub Action workflow to run the unit tests in three different PHP versions (7.4, 8.0, and 8.2), which seemed reasonable.

First, the tests failed because the setup script (from the scaffolding) required Subversion to be installed. This should have been included in the `.github/workflows/testing.yml` file, but it wasn't. I just had to add an additional step, "Install SVN" and everything worked.

## Final Touches

I'm now mostly experimenting with this setup. I've added new scripts to generate test coverage reports so I can look for cases that I still need to write tests for. The existing plugin doesn't seem to have any existing unit tests, so I'm starting from scratch.

I also have linting configured so I can make sure the code follows [WordPress Coding Standards](https://github.com/WordPress/WordPress-Coding-Standards).
