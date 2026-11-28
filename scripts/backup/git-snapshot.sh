#!/usr/bin/env bash
# Commit whatever changed in the site (everything .gitignore lets in) with a
# timestamped message and push it. Nothing changed, nothing committed; the push
# runs either way so one that failed last time goes out now. Run hourly from
# cron on the server; exits non-zero on any failure.
#
# backup.env setting (optional):
#   GIT_SNAPSHOT_HEARTBEAT_URL  fetched after a successful push
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
heartbeat=$(sed -n 's/^GIT_SNAPSHOT_HEARTBEAT_URL=//p' backup.env 2>/dev/null || true)

exec 9>.git/snapshot.lock
flock -n 9 || { echo "$(date -u) another snapshot is running" >&2; exit 0; }

git add -A
if git diff --cached --quiet; then
  echo "$(date -u) nothing changed" >&2
else
  git commit -q -m "Snapshot $(date -u '+%Y-%m-%d %H:%M UTC')"
  echo "$(date -u) committed $(git rev-parse --short HEAD): $(git show --stat --format= HEAD | tail -1)" >&2
fi
git push -q origin HEAD

if [ -n "$heartbeat" ]; then
  curl -fsS -m 10 --retry 3 "$heartbeat" >/dev/null
fi
