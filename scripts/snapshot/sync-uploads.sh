#!/bin/sh
# Copy new and changed files from the live WordPress uploads, read-only, into
# _local/snapshot/wp-content/uploads/, which the import reads.
set -eu
cd "$(dirname "$0")/../.."
rsync -a --itemize-changes geekity06web:/opt/stacks/asdo/wp-content/uploads/ _local/snapshot/wp-content/uploads/
