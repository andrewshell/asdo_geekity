#!/bin/sh
# Export the live WordPress as WXR, read-only, through the asdo stack's wpcli
# container, to _local/andrewshell039sweblog.WordPress.<date>.xml, and point
# _local/wordpress.xml (what the import and the checks read) at it.
set -eu
cd "$(dirname "$0")/../.."
name="andrewshell039sweblog.WordPress.$(date -u +%Y-%m-%d).xml"
ssh -o BatchMode=yes geekity06web \
  'cd /opt/stacks/asdo && docker compose --profile cli run --rm -T wpcli wp --allow-root export --stdout' \
  > "_local/$name.tmp"
grep -c '<item>' "_local/$name.tmp" | sed 's/$/ items/'
mv "_local/$name.tmp" "_local/$name"
ln -sfn "$name" _local/wordpress.xml
echo "_local/wordpress.xml -> $name"
