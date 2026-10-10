#!/bin/sh
# Export the Jetpack Markdown source (post_content_filtered) of every
# _wpcom_is_markdown post and page from the live WordPress, read-only, to
# _local/snapshot/markdown.json. Runs the PHP through the asdo stack's wpcli
# container so the bytes go straight to the file. Rerun at cutover.
set -eu
cd "$(dirname "$0")/../.."
ssh -o BatchMode=yes geekity06web \
  'cd /opt/stacks/asdo && docker compose --profile cli run --rm -T wpcli wp --allow-root eval-file -' \
  < scripts/snapshot/export-markdown.php > _local/snapshot/markdown.json.tmp
python3 -c "import json,sys; d=json.load(open('_local/snapshot/markdown.json.tmp')); print(d['exported_at'], len(d['items']), 'items')"
mv _local/snapshot/markdown.json.tmp _local/snapshot/markdown.json
